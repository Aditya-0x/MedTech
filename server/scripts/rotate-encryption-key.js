const crypto = require('crypto');

const ENVELOPE_PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const HEX_KEY_REGEX = /^[0-9a-fA-F]{64}$/;
const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

const STRING_FIELDS = ['claim', 'synthesis'];
const JSON_FIELDS = ['verdict', 'sources'];

const DEFAULT_BATCH_SIZE = 100;
const MIN_BATCH_SIZE = 1;
const MAX_BATCH_SIZE = 500;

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

function resolveKeyInput(explicitKey, envName, { required = false } = {}) {
  if (Buffer.isBuffer(explicitKey)) {
    if (explicitKey.length !== KEY_LENGTH) {
      throw new Error(`${envName} must be a 32-byte Buffer.`);
    }
    return explicitKey;
  }

  const raw = explicitKey !== undefined ? explicitKey : process.env[envName];
  if (typeof raw !== 'string' || !raw.trim()) {
    if (required) {
      throw new Error(`${envName} must be set to a 32-byte AES-256 key (64 hex chars or base64).`);
    }
    return null;
  }

  const parsed = parseKey(raw);
  if (!parsed) {
    throw new Error(`${envName} must be a 32-byte AES-256 key encoded as 64 hex characters or base64.`);
  }
  return parsed;
}

function isEncryptedStringEnvelope(value) {
  return typeof value === 'string' && value.startsWith(ENVELOPE_PREFIX);
}

function isEncryptedJsonEnvelope(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    value._enc === 'v1' &&
    typeof value.data === 'string'
  );
}

function encryptStringWithKey(value, key) {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const ciphertext = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENVELOPE_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${ciphertext.toString('base64')}`;
}

function tryDecryptStringWithKey(envelope, key) {
  if (!key || !isEncryptedStringEnvelope(envelope)) {
    return { ok: false, plaintext: null };
  }

  const parts = envelope.slice(ENVELOPE_PREFIX.length).split(':');
  if (parts.length !== 3) {
    return { ok: false, plaintext: null };
  }

  const [ivB64, tagB64, ctB64] = parts;
  if (
    !ivB64 ||
    !tagB64 ||
    !BASE64_REGEX.test(ivB64) ||
    !BASE64_REGEX.test(tagB64) ||
    (ctB64 && !BASE64_REGEX.test(ctB64))
  ) {
    return { ok: false, plaintext: null };
  }

  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = ctB64 ? Buffer.from(ctB64, 'base64') : Buffer.alloc(0);

  if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
    return { ok: false, plaintext: null };
  }

  try {
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return { ok: true, plaintext: plaintext.toString('utf8') };
  } catch {
    return { ok: false, plaintext: null };
  }
}

function tryDecryptJsonWithKey(envelope, key) {
  if (!isEncryptedJsonEnvelope(envelope)) {
    return { ok: false, value: null };
  }
  const decrypted = tryDecryptStringWithKey(envelope.data, key);
  if (!decrypted.ok) {
    return { ok: false, value: null };
  }
  try {
    return { ok: true, value: JSON.parse(decrypted.plaintext) };
  } catch {
    return { ok: false, value: null };
  }
}

/**
 * Returns true if a History field value is plaintext or cannot be decrypted
 * using ONLY the active DATA_ENCRYPTION_KEY (e.g. encrypted with previous key
 * or malformed). Returns false for null/undefined or values already encrypted
 * with the active key.
 */
function needsRotation(value, { activeKey } = {}) {
  if (value === null || value === undefined) {
    return false;
  }

  const resolvedActive = resolveKeyInput(activeKey, 'DATA_ENCRYPTION_KEY', { required: false });

  if (isEncryptedStringEnvelope(value)) {
    if (!resolvedActive) return true;
    return !tryDecryptStringWithKey(value, resolvedActive).ok;
  }

  if (isEncryptedJsonEnvelope(value)) {
    if (!resolvedActive) return true;
    return !tryDecryptJsonWithKey(value, resolvedActive).ok;
  }

  return true;
}

/**
 * Plans encryption/key-rotation updates for a single History row without
 * mutating the database or exposing any plaintext/key material.
 * Rows with any unreadable field are flagged `action: 'unreadable'` with
 * `data: null` so they are never overwritten.
 */
function planHistoryRotation(row, { activeKey, previousKey } = {}) {
  if (!row || typeof row !== 'object') {
    throw new Error('History row must be an object.');
  }

  const resolvedActive = resolveKeyInput(activeKey, 'DATA_ENCRYPTION_KEY', { required: true });
  const resolvedPrevious = resolveKeyInput(previousKey, 'DATA_ENCRYPTION_KEY_PREVIOUS', { required: false });

  const data = {};
  const fieldsToRotate = [];
  const unreadableFields = [];

  for (const field of STRING_FIELDS) {
    if (!(field in row) || row[field] === null || row[field] === undefined) {
      continue;
    }

    const value = row[field];
    if (typeof value !== 'string') {
      unreadableFields.push(field);
      continue;
    }

    if (!isEncryptedStringEnvelope(value)) {
      data[field] = encryptStringWithKey(value, resolvedActive);
      fieldsToRotate.push(field);
      continue;
    }

    if (tryDecryptStringWithKey(value, resolvedActive).ok) {
      continue;
    }

    const fromPrevious = tryDecryptStringWithKey(value, resolvedPrevious);
    if (fromPrevious.ok) {
      data[field] = encryptStringWithKey(fromPrevious.plaintext, resolvedActive);
      fieldsToRotate.push(field);
    } else {
      unreadableFields.push(field);
    }
  }

  for (const field of JSON_FIELDS) {
    if (!(field in row) || row[field] === null || row[field] === undefined) {
      continue;
    }

    const value = row[field];
    if (!isEncryptedJsonEnvelope(value)) {
      data[field] = {
        _enc: 'v1',
        data: encryptStringWithKey(JSON.stringify(value), resolvedActive),
      };
      fieldsToRotate.push(field);
      continue;
    }

    if (tryDecryptJsonWithKey(value, resolvedActive).ok) {
      continue;
    }

    const fromPrevious = tryDecryptJsonWithKey(value, resolvedPrevious);
    if (fromPrevious.ok) {
      data[field] = {
        _enc: 'v1',
        data: encryptStringWithKey(JSON.stringify(fromPrevious.value), resolvedActive),
      };
      fieldsToRotate.push(field);
    } else {
      unreadableFields.push(field);
    }
  }

  if (unreadableFields.length > 0) {
    return {
      id: row.id ?? null,
      action: 'unreadable',
      data: null,
      fieldsToRotate: [],
      unreadableFields,
    };
  }

  if (fieldsToRotate.length > 0) {
    return {
      id: row.id ?? null,
      action: 'rotate',
      data,
      fieldsToRotate,
      unreadableFields: [],
    };
  }

  return {
    id: row.id ?? null,
    action: 'skip',
    data: null,
    fieldsToRotate: [],
    unreadableFields: [],
  };
}

function parseBatchSize(rawValue) {
  const parsed = Number.parseInt(String(rawValue), 10);
  if (!Number.isFinite(parsed)) {
    throw new Error('--batch-size must be a positive integer.');
  }
  return Math.min(MAX_BATCH_SIZE, Math.max(MIN_BATCH_SIZE, parsed));
}

function parseCliArgs(argv) {
  let apply = false;
  let dryRun = false;
  let batchSize = DEFAULT_BATCH_SIZE;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') {
      apply = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg.startsWith('--batch-size=')) {
      batchSize = parseBatchSize(arg.slice('--batch-size='.length));
    } else if (arg === '--batch-size') {
      if (i + 1 >= argv.length) {
        throw new Error('--batch-size requires a value.');
      }
      i += 1;
      batchSize = parseBatchSize(argv[i]);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (apply && dryRun) {
    throw new Error('Cannot combine --apply and --dry-run.');
  }

  return { apply, dryRun: !apply, batchSize };
}

async function runCli(argv = process.argv.slice(2)) {
  require('dotenv').config();
  const options = parseCliArgs(argv);

  const activeKey = resolveKeyInput(undefined, 'DATA_ENCRYPTION_KEY', { required: true });
  const previousKey = resolveKeyInput(undefined, 'DATA_ENCRYPTION_KEY_PREVIOUS', { required: false });

  const { prisma, disconnectPrisma } = require('../prisma/client');
  const counters = {
    scanned: 0,
    wouldRotate: 0,
    rotated: 0,
    alreadyActive: 0,
    unreadable: 0,
    failed: 0,
  };

  let cursorId = null;

  try {
    while (true) {
      const rows = await prisma.history.findMany({
        take: options.batchSize,
        ...(cursorId ? { skip: 1, cursor: { id: cursorId } } : {}),
        orderBy: { id: 'asc' },
        select: {
          id: true,
          claim: true,
          synthesis: true,
          verdict: true,
          sources: true,
        },
      });

      if (rows.length === 0) {
        break;
      }

      for (const row of rows) {
        counters.scanned += 1;
        const plan = planHistoryRotation(row, { activeKey, previousKey });

        if (plan.action === 'skip') {
          counters.alreadyActive += 1;
          continue;
        }

        if (plan.action === 'unreadable') {
          counters.unreadable += 1;
          continue;
        }

        if (options.dryRun) {
          counters.wouldRotate += 1;
          continue;
        }

        try {
          await prisma.history.update({
            where: { id: plan.id },
            data: plan.data,
          });
          counters.rotated += 1;
        } catch {
          counters.failed += 1;
        }
      }

      cursorId = rows[rows.length - 1].id;
    }

    console.log(
      JSON.stringify({
        event: 'history_key_rotation_complete',
        mode: options.apply ? 'apply' : 'dry-run',
        batchSize: options.batchSize,
        ...counters,
      })
    );

    if (counters.failed > 0 || counters.unreadable > 0) {
      process.exitCode = 1;
    }
  } finally {
    await disconnectPrisma().catch(() => {});
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error(
      JSON.stringify({
        event: 'history_key_rotation_error',
        message: err instanceof Error ? err.message : 'Rotation failed',
      })
    );
    process.exit(1);
  });
}

module.exports = {
  needsRotation,
  planHistoryRotation,
  parseCliArgs,
  runCli,
};
