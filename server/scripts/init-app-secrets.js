const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

/**
 * Safely initializes or verifies DATA_ENCRYPTION_KEY and ORIGIN_VERIFY_SECRET
 * inside an existing AWS Secrets Manager JSON secret (med-verify/<env>/app-secrets)
 * WITHOUT overwriting JWT_SECRET or printing any secret values.
 *
 * Usage:
 *   node server/scripts/init-app-secrets.js --env=prod --region=ap-south-1
 *   node server/scripts/init-app-secrets.js --env=staging --region=us-east-1 --check-only
 */
function parseArgs(argv) {
  let envName = 'prod';
  let region = 'us-east-1';
  let checkOnly = false;
  let includeOriginVerify = true;

  for (const arg of argv) {
    if (arg.startsWith('--env=')) {
      envName = arg.slice('--env='.length).trim();
    } else if (arg.startsWith('--region=')) {
      region = arg.slice('--region='.length).trim();
    } else if (arg === '--check-only') {
      checkOnly = true;
    } else if (arg === '--skip-origin-verify') {
      includeOriginVerify = false;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!/^[a-z0-9-]+$/.test(envName)) {
    throw new Error('Invalid --env value.');
  }
  if (!/^[a-z]{2}-[a-z]+-\d+$/.test(region)) {
    throw new Error('Invalid --region value.');
  }

  return { envName, region, checkOnly, includeOriginVerify };
}

function planAppSecretsUpdate(existingObj, { includeOriginVerify = true } = {}) {
  const next = { ...(existingObj && typeof existingObj === 'object' ? existingObj : {}) };
  const addedKeys = [];

  if (!next.DATA_ENCRYPTION_KEY) {
    next.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
    addedKeys.push('DATA_ENCRYPTION_KEY');
  }
  if (includeOriginVerify && !next.ORIGIN_VERIFY_SECRET) {
    next.ORIGIN_VERIFY_SECRET = crypto.randomBytes(32).toString('hex');
    addedKeys.push('ORIGIN_VERIFY_SECRET');
  }

  return {
    next,
    addedKeys,
    summary: {
      keys: Object.keys(next).sort(),
      hasJwtSecret: Boolean(next.JWT_SECRET),
      dekHex64: /^[0-9a-f]{64}$/i.test(next.DATA_ENCRYPTION_KEY || ''),
      ovsHex64: /^[0-9a-f]{64}$/i.test(next.ORIGIN_VERIFY_SECRET || ''),
    },
  };
}

function runCli(argv = process.argv.slice(2)) {
  const { envName, region, checkOnly, includeOriginVerify } = parseArgs(argv);
  const secretId = `med-verify/${envName}/app-secrets`;

  const raw = execFileSync(
    'aws',
    [
      'secretsmanager',
      'get-secret-value',
      '--region',
      region,
      '--secret-id',
      secretId,
      '--query',
      'SecretString',
      '--output',
      'text',
    ],
    { encoding: 'utf8' }
  );

  const existing = JSON.parse(raw);
  const plan = planAppSecretsUpdate(existing, { includeOriginVerify });

  if (!checkOnly && plan.addedKeys.length > 0) {
    const tmpPath = path.join(
      os.tmpdir(),
      `mv-app-secrets-${process.pid}-${crypto.randomBytes(6).toString('hex')}.json`
    );
    try {
      fs.writeFileSync(tmpPath, JSON.stringify(plan.next), { encoding: 'utf8', mode: 0o600 });
      execFileSync(
        'aws',
        [
          'secretsmanager',
          'put-secret-value',
          '--region',
          region,
          '--secret-id',
          secretId,
          '--secret-string',
          `file://${tmpPath}`,
        ],
        { stdio: 'ignore' }
      );
    } finally {
      try {
        fs.unlinkSync(tmpPath);
      } catch {}
    }
  }

  console.log(
    JSON.stringify({
      event: 'app_secrets_init',
      secretId,
      region,
      mode: checkOnly ? 'check-only' : 'apply',
      addedKeys: plan.addedKeys,
      ...plan.summary,
    })
  );
}

if (require.main === module) {
  try {
    runCli();
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'app_secrets_init_error',
        message: err instanceof Error ? err.message : 'Failed to update app secrets',
      })
    );
    process.exit(1);
  }
}

module.exports = { parseArgs, planAppSecretsUpdate, runCli };
