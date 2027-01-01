const axios = require('axios');
const FormData = require('form-data');
const { callWithModelFallback } = require('./geminiClient');

const MIME_TO_FILENAME = {
  'image/jpeg': 'screenshot.jpg',
  'image/jpg': 'screenshot.jpg',
  'image/png': 'screenshot.png',
  'image/webp': 'screenshot.webp',
  'image/gif': 'screenshot.gif',
};

function getFilenameForMime(mimeType) {
  return MIME_TO_FILENAME[(mimeType || '').toLowerCase()] || 'screenshot.jpg';
}

const OCR_PRIMARY_BUDGET_MS = 18000;
const OCR_UPLOAD_TIMEOUT_MS = 8000;
const OCR_CLEANUP_TIMEOUT_MS = 3000;
const OCR_CLEANUP_RETRY_DELAY_MS = 250;
const PIXTRAL_TIMEOUT_MS = 18000;
const GEMINI_VISION_TIMEOUT_MS = 15000;
const TOTAL_OCR_BUDGET_MS = 51000; // 18s OCR + 18s Pixtral + 15s Gemini (< 55s)

function isAbortError(err, signal) {
  return Boolean(
    signal?.aborted ||
    err?.code === 'ERR_CANCELED' ||
    err?.name === 'AbortError' ||
    err?.name === 'CanceledError'
  );
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    const err = new Error('OCR request aborted');
    err.code = 'ERR_CANCELED';
    throw err;
  }
}

function createDeadlineSignal(parentSignal, timeoutMs) {
  const controller = new AbortController();
  let timer = null;
  const onParentAbort = () => controller.abort(parentSignal.reason);

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  if (timeoutMs > 0 && !controller.signal.aborted) {
    timer = setTimeout(() => {
      const err = new Error('OCR fallback deadline exceeded');
      err.code = 'ECONNABORTED';
      controller.abort(err);
    }, timeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  const cleanup = () => {
    if (timer) clearTimeout(timer);
    if (parentSignal) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  };

  return { signal: controller.signal, cleanup };
}

/**
 * Secondary fallback: Use Google Gemini Multimodal Vision API to extract text from image
 */
async function extractTextViaGemini(base64Image, mimeType, signal, remainingBudgetMs = GEMINI_VISION_TIMEOUT_MS) {
  throwIfAborted(signal);
  const perModelTimeoutMs = Math.max(1000, Math.min(GEMINI_VISION_TIMEOUT_MS, remainingBudgetMs));
  const deadline = createDeadlineSignal(signal, remainingBudgetMs);

  try {
    const { text } = await callWithModelFallback(
      {
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64Image,
            },
          },
          {
            text: 'Extract ALL text from this image exactly as it appears. This is a screenshot containing medical or health claims. Return only the raw extracted text, preserving line breaks. Do not add any commentary or summary.',
          },
        ],
        thinkingLevel: 'LOW',
        maxOutputTokens: 32768,
        timeout: perModelTimeoutMs,
      },
      'OCR Gemini Fallback',
      { signal: deadline.signal, perModelTimeoutMs }
    );
    return text.trim();
  } catch (err) {
    if (isAbortError(err, signal)) {
      throw err;
    }
    throw new Error(`All OCR options (Mistral and Gemini fallback) failed. Last error: ${err.message}`);
  } finally {
    deadline.cleanup();
  }
}

/**
 * Extracts text from an image buffer using Mistral OCR API (mistral-ocr-latest)
 * with Pixtral and Gemini Vision fallbacks.
 *
 * Privacy notice: raw image bytes are sent unredacted to third-party OCR/vision
 * providers (Mistral and, on fallback, Google Gemini) unless the image is
 * cropped or redacted client-side before upload.
 *
 * @param {Buffer} imageBuffer - Image file buffer
 * @param {string} mimeType - e.g. 'image/jpeg'
 * @param {Object} [options]
 * @param {AbortSignal} [options.signal] - Optional abort signal
 * @returns {Promise<string>} - Extracted text
 */
async function extractTextFromImage(imageBuffer, mimeType = 'image/jpeg', { signal } = {}) {
  const startTime = Date.now();
  throwIfAborted(signal);

  const base64Image = imageBuffer.toString('base64');
  const mistralApiKey = process.env.MISTRAL_API_KEY;

  if (mistralApiKey && mistralApiKey.trim()) {
    const dataUri = `data:${mimeType};base64,${base64Image}`;
    let fileId = null;

    // 1. Try Mistral OCR primary flow (upload + OCR capped at 18s combined)
    try {
      const formData = new FormData();
      formData.append('file', imageBuffer, {
        filename: getFilenameForMime(mimeType),
        contentType: mimeType
      });
      formData.append('purpose', 'ocr');

      console.log('📤 Uploading screenshot to Mistral Storage...');
      const uploadResponse = await axios.post(
        'https://api.mistral.ai/v1/files',
        formData,
        {
          headers: {
            'Authorization': `Bearer ${mistralApiKey}`,
            ...formData.getHeaders()
          },
          timeout: OCR_UPLOAD_TIMEOUT_MS,
          ...(signal ? { signal } : {})
        }
      );

      fileId = uploadResponse.data?.id;
      if (!fileId) {
        throw new Error('Failed to obtain file ID from Mistral Files storage');
      }
      console.log(`✅ File uploaded to Mistral. ID: ${fileId}`);

      throwIfAborted(signal);
      const ocrTimeout = Math.max(1000, OCR_PRIMARY_BUDGET_MS - (Date.now() - startTime));

      console.log(`🔍 Processing OCR on file ID: ${fileId}...`);
      const response = await axios.post(
        'https://api.mistral.ai/v1/ocr',
        {
          model: 'mistral-ocr-latest',
          document: {
            type: 'file',
            file_id: fileId
          }
        },
        {
          headers: {
            'Authorization': `Bearer ${mistralApiKey}`,
            'Content-Type': 'application/json'
          },
          timeout: ocrTimeout,
          ...(signal ? { signal } : {})
        }
      );

      let ocrText = '';
      if (Array.isArray(response.data?.pages) && response.data.pages.length > 0) {
        ocrText = response.data.pages.map(p => p.markdown || p.text || '').join('\n').trim();
      } else if (typeof response.data?.text === 'string') {
        ocrText = response.data.text.trim();
      }

      if (ocrText) {
        return ocrText;
      }

      console.log('⚠️ Mistral primary OCR returned empty text. Falling back to Pixtral chat...');
    } catch (err) {
      if (isAbortError(err, signal)) {
        throw err;
      }
      console.error('❌ Mistral OCR primary workflow error:', err.response?.data || err.message);
    } finally {
      if (fileId) {
        await cleanupMistralFile(fileId, mistralApiKey);
      }
    }

    throwIfAborted(signal);

    // 2. Try Mistral Pixtral vision chat completions
    try {
      console.log('🔄 Trying Mistral Pixtral Vision chat completions fallback...');
      const pixtralText = await extractTextViaChat(dataUri, mistralApiKey, signal);
      if (pixtralText && pixtralText.trim()) {
        return pixtralText.trim();
      }
    } catch (err) {
      if (isAbortError(err, signal)) {
        throw err;
      }
      console.error('❌ Mistral Pixtral Vision chat fallback error:', err.response?.data || err.message);
    }
  } else {
    console.warn('⚠️ MISTRAL_API_KEY not configured. Skipping Mistral OCR and using Gemini Vision fallback.');
  }

  throwIfAborted(signal);

  const remainingBudgetMs = TOTAL_OCR_BUDGET_MS - (Date.now() - startTime);
  if (remainingBudgetMs <= 0) {
    throw new Error('OCR timeout: total budget exceeded before Gemini fallback.');
  }

  // 3. Try Google Gemini Vision API fallback
  try {
    console.log('🔄 Trying Google Gemini Vision API fallback...');
    const geminiText = await extractTextViaGemini(base64Image, mimeType, signal, remainingBudgetMs);
    if (geminiText && geminiText.trim()) {
      return geminiText.trim();
    }
  } catch (err) {
    console.error('❌ Google Gemini Vision fallback error:', err.message);
    throw err;
  }

  throw new Error('All OCR methods failed to extract text from the image.');
}

function isTransientCleanupError(err) {
  const status = err?.response?.status;
  if (typeof status === 'number') {
    return status === 429 || (status >= 500 && status <= 599);
  }
  return true;
}

function delayMs(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  });
}

/**
 * Clean up temporary files in Mistral storage.
 * Intentionally ignores the caller's abort signal so aborted user requests do
 * not leak already-uploaded files; uses a standalone AbortSignal.timeout per
 * attempt and retries once on transient errors.
 *
 * @param {string} fileId - Mistral file ID to delete
 * @param {string} [apiKey] - Mistral API key
 * @param {AbortSignal} [_signal] - Ignored to prevent aborting cleanup
 */
async function cleanupMistralFile(fileId, apiKey = process.env.MISTRAL_API_KEY, _signal) {
  if (!fileId || !apiKey) return;

  const maxAttempts = 2;
  let lastErr = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await axios.delete(
        `https://api.mistral.ai/v1/files/${fileId}`,
        {
          headers: {
            'Authorization': `Bearer ${apiKey}`
          },
          timeout: OCR_CLEANUP_TIMEOUT_MS,
          signal: AbortSignal.timeout(OCR_CLEANUP_TIMEOUT_MS),
        }
      );
      console.log(`🗑️ Successfully deleted temporary Mistral file: ${fileId}`);
      return;
    } catch (deleteErr) {
      lastErr = deleteErr;
      const status = deleteErr?.response?.status;
      if (status === 404) {
        console.log(`ℹ️ Temporary Mistral file already deleted (404): ${fileId}`);
        return;
      }

      if (attempt < maxAttempts && isTransientCleanupError(deleteErr)) {
        await delayMs(OCR_CLEANUP_RETRY_DELAY_MS);
        continue;
      }
      break;
    }
  }

  console.error(JSON.stringify({
    event: 'mistral_file_cleanup_failed',
    fileId,
    attempts: lastErr && isTransientCleanupError(lastErr) ? maxAttempts : 1,
    status: lastErr?.response?.status ?? null,
    code: lastErr?.code ?? lastErr?.name ?? null,
    message: lastErr?.message ?? 'Unknown deletion error',
    timestamp: new Date().toISOString(),
  }));
}

/**
 * Fallback: Use Mistral vision chat to extract text from image
 */
async function extractTextViaChat(dataUri, apiKey = process.env.MISTRAL_API_KEY, signal) {
  throwIfAborted(signal);
  const response = await axios.post(
    'https://api.mistral.ai/v1/chat/completions',
    {
      model: 'pixtral-12b-2409',
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image_url',
              image_url: { url: dataUri }
            },
            {
              type: 'text',
              text: 'Extract ALL text from this image exactly as it appears. This is likely a screenshot of a social media post with health/medical claims. Return only the raw extracted text, preserving line breaks. Do not add commentary.'
            }
          ]
        }
      ],
      max_tokens: 2000
    },
    {
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      timeout: PIXTRAL_TIMEOUT_MS,
      ...(signal ? { signal } : {})
    }
  );

  const content = response.data?.choices?.[0]?.message?.content;
  if (typeof content === 'string') {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map(part => (typeof part === 'string' ? part : part?.text || ''))
      .join('\n')
      .trim();
  }
  return '';
}

module.exports = { extractTextFromImage, cleanupMistralFile };
