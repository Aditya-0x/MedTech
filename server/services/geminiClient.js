const axios = require('axios');

// Current Gemini 4 Hydrogen model and supported active fallbacks
const MODEL_CONFIGS = [
  { model: 'gemini-4-hydrogen', apiVersion: 'v1beta', supportsThinkingLevel: true },
  { model: 'gemini-3.5-flash-lite', apiVersion: 'v1beta', supportsThinkingLevel: true },
  { model: 'gemini-3.1-flash-lite', apiVersion: 'v1beta', supportsThinkingLevel: false },
];

/**
 * Retrieve the configured Gemini API key from environment variables.
 */
function getGeminiApiKey() {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey || !String(apiKey).trim()) {
    throw new Error('Missing Gemini API key: set GEMINI_API_KEY or GOOGLE_API_KEY in environment variables.');
  }
  return String(apiKey).trim();
}

/**
 * Extract concatenated non-thought text parts from a generateContent response.
 */
function extractResponseText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((part) => !part.thought && typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
}

/**
 * Parse JSON returned by Gemini safely:
 * tries direct JSON.parse first so backticks inside JSON string fields do not corrupt parsing.
 */
function parseJsonResponse(rawText) {
  const trimmed = typeof rawText === 'string' ? rawText.trim() : '';
  if (!trimmed) {
    throw new Error('Empty JSON text');
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
    try {
      return JSON.parse(candidate);
    } catch {
      const firstBrace = candidate.indexOf('{');
      const lastBrace = candidate.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
      }
      throw new Error('Failed to parse JSON response from Gemini');
    }
  }
}

const DEFAULT_PER_MODEL_TIMEOUT_MS = 16000;

/**
 * Call the Gemini REST API (generateContent) for a specific model config.
 */
async function callGeminiGenerateContent({
  model,
  apiVersion,
  supportsThinkingLevel = false,
  systemPrompt,
  parts,
  responseSchema,
  responseMimeType,
  thinkingLevel = 'MEDIUM',
  maxOutputTokens = 32768,
  timeout = DEFAULT_PER_MODEL_TIMEOUT_MS,
  signal,
}) {
  const apiKey = getGeminiApiKey();
  const url = `https://generativelanguage.googleapis.com/${apiVersion}/models/${model}:generateContent`;

  const generationConfig = {
    maxOutputTokens,
  };
  if (responseMimeType) generationConfig.responseMimeType = responseMimeType;
  if (responseSchema) generationConfig.responseSchema = responseSchema;
  if (supportsThinkingLevel && thinkingLevel) {
    generationConfig.thinkingConfig = { thinkingLevel };
  }

  const body = {
    contents: [
      {
        role: 'user',
        parts,
      },
    ],
    generationConfig,
  };

  if (systemPrompt) {
    body.system_instruction = {
      parts: [{ text: systemPrompt }],
    };
  }

  const response = await axios.post(url, body, {
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    timeout,
    ...(signal ? { signal } : {}),
  });

  const blockReason = response.data?.promptFeedback?.blockReason;
  const candidate = response.data?.candidates?.[0];
  const finishReason = candidate?.finishReason;

  if (!candidate && blockReason) {
    throw new Error(`Gemini prompt blocked (blockReason: ${blockReason})`);
  }

  if (
    finishReason === 'SAFETY' ||
    finishReason === 'RECITATION' ||
    finishReason === 'PROHIBITED_CONTENT' ||
    finishReason === 'BLOCKLIST' ||
    finishReason === 'SPII'
  ) {
    throw new Error(`Gemini response blocked (finishReason: ${finishReason})`);
  }

  if (finishReason === 'MAX_TOKENS') {
    console.warn(`⚠️  Gemini (${model}) stopped at MAX_TOKENS; output may be truncated.`);
  }

  const text = extractResponseText(response.data);
  if (!text) throw new Error('Empty response from Gemini');
  return text;
}

function isAbortError(err, signal) {
  return Boolean(
    signal?.aborted ||
    err?.code === 'ERR_CANCELED' ||
    err?.name === 'AbortError' ||
    err?.name === 'CanceledError'
  );
}

/**
 * Determine whether an error justifies trying the next fallback model.
 * Configuration/auth errors (e.g. missing API key, 401/403, 400) and aborts are NOT recoverable.
 */
function isRecoverableGeminiError(err, signal) {
  if (isAbortError(err, signal)) {
    return false;
  }

  const msg = err?.response?.data?.error?.message || err?.message || '';
  if (msg.includes('API key') || msg.includes('API_KEY')) {
    return false;
  }

  const status = err?.response?.status || 0;
  if (status === 400 || status === 401 || status === 403) {
    return false;
  }

  if (status === 429 || status === 404 || status === 500 || status === 503 || status === 504) {
    return true;
  }

  const networkCodes = new Set(['ECONNABORTED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET', 'EAI_AGAIN']);
  if (networkCodes.has(err?.code) || (!err?.response && err?.request)) {
    return true;
  }

  const lowerMsg = msg.toLowerCase();
  return (
    lowerMsg.includes('quota') ||
    lowerMsg.includes('not found') ||
    lowerMsg.includes('resource_exhausted') ||
    lowerMsg.includes('timeout') ||
    lowerMsg.includes('empty response from gemini') ||
    lowerMsg.includes('finishreason: safety') ||
    lowerMsg.includes('network error')
  );
}

/**
 * Execute a Gemini request across MODEL_CONFIGS, falling back on transient/availability errors.
 * Keeps total 3-model chain timeout under CloudFront's 60s limit (16s * 3 = 48s max by default).
 */
async function callWithModelFallback(
  options = {},
  logPrefix = 'Gemini',
  { signal: optSignal, perModelTimeoutMs = DEFAULT_PER_MODEL_TIMEOUT_MS } = {}
) {
  // Validate API key upfront so missing configuration fails fast without cycling fallbacks
  getGeminiApiKey();

  const signal = optSignal || options?.signal;
  const effectiveTimeout = Math.min(
    options?.timeout ?? perModelTimeoutMs,
    perModelTimeoutMs
  );

  let lastError = null;

  for (const cfg of MODEL_CONFIGS) {
    if (signal?.aborted) {
      const abortErr = new Error('Gemini request aborted');
      abortErr.code = 'ERR_CANCELED';
      throw abortErr;
    }

    try {
      console.log(`🤖 ${logPrefix}: Trying ${cfg.model} (${cfg.apiVersion})`);
      const text = await callGeminiGenerateContent({
        ...options,
        ...cfg,
        timeout: effectiveTimeout,
        ...(signal ? { signal } : {}),
      });
      console.log(`✅ ${logPrefix}: ${cfg.model} responded (${text.length} chars)`);
      return { text, model: cfg.model };
    } catch (err) {
      const status = err.response?.status || 0;
      const msg = err.response?.data?.error?.message || err.message || '';
      console.warn(`⚠️  ${logPrefix} ${cfg.model} (${cfg.apiVersion}): ${status} — ${msg.slice(0, 80)}`);

      if (isAbortError(err, signal)) {
        throw err;
      }

      if (isRecoverableGeminiError(err, signal)) {
        lastError = err;
        continue;
      }
      throw err;
    }
  }

  throw new Error(
    `All Gemini models unavailable. Last: ${lastError?.response?.data?.error?.message?.slice(0, 200) || lastError?.message || 'unknown'}`
  );
}

module.exports = {
  MODEL_CONFIGS,
  getGeminiApiKey,
  extractResponseText,
  parseJsonResponse,
  callGeminiGenerateContent,
  callWithModelFallback,
};
