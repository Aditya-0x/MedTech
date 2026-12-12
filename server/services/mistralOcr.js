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

/**
 * Secondary fallback: Use Google Gemini Multimodal Vision API to extract text from image
 */
async function extractTextViaGemini(base64Image, mimeType) {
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
        timeout: 25000,
      },
      'OCR Gemini Fallback'
    );
    return text.trim();
  } catch (err) {
    throw new Error(`All OCR options (Mistral and Gemini fallback) failed. Last error: ${err.message}`);
  }
}

/**
 * Extracts text from an image buffer using Mistral OCR API (mistral-ocr-latest) with Pixtral & Gemini fallbacks
 * @param {Buffer} imageBuffer - Image file buffer
 * @param {string} mimeType - e.g. 'image/jpeg'
 * @returns {Promise<string>} - Extracted text
 */
async function extractTextFromImage(imageBuffer, mimeType = 'image/jpeg') {
  const base64Image = imageBuffer.toString('base64');
  const mistralApiKey = process.env.MISTRAL_API_KEY;

  if (mistralApiKey && mistralApiKey.trim()) {
    const dataUri = `data:${mimeType};base64,${base64Image}`;
    let fileId = null;

    // 1. Try Mistral OCR primary flow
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
          timeout: 20000
        }
      );

      fileId = uploadResponse.data?.id;
      if (!fileId) {
        throw new Error('Failed to obtain file ID from Mistral Files storage');
      }
      console.log(`✅ File uploaded to Mistral. ID: ${fileId}`);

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
          timeout: 25000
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
      console.error('❌ Mistral OCR primary workflow error:', err.response?.data || err.message);
    } finally {
      if (fileId) {
        await cleanupMistralFile(fileId, mistralApiKey);
      }
    }

    // 2. Try Mistral Pixtral vision chat completions
    try {
      console.log('🔄 Trying Mistral Pixtral Vision chat completions fallback...');
      const pixtralText = await extractTextViaChat(dataUri, mistralApiKey);
      if (pixtralText && pixtralText.trim()) {
        return pixtralText.trim();
      }
    } catch (err) {
      console.error('❌ Mistral Pixtral Vision chat fallback error:', err.response?.data || err.message);
    }
  } else {
    console.warn('⚠️ MISTRAL_API_KEY not configured. Skipping Mistral OCR and using Gemini Vision fallback.');
  }

  // 3. Try Google Gemini Vision API fallback
  try {
    console.log('🔄 Trying Google Gemini Vision API fallback...');
    const geminiText = await extractTextViaGemini(base64Image, mimeType);
    if (geminiText && geminiText.trim()) {
      return geminiText.trim();
    }
  } catch (err) {
    console.error('❌ Google Gemini Vision fallback error:', err.message);
    throw err;
  }

  throw new Error('All OCR methods failed to extract text from the image.');
}

/**
 * Clean up temporary files in Mistral storage
 */
async function cleanupMistralFile(fileId, apiKey = process.env.MISTRAL_API_KEY) {
  if (!fileId || !apiKey) return;
  try {
    await axios.delete(
      `https://api.mistral.ai/v1/files/${fileId}`,
      {
        headers: {
          'Authorization': `Bearer ${apiKey}`
        },
        timeout: 10000
      }
    );
    console.log(`🗑️ Successfully deleted temporary Mistral file: ${fileId}`);
  } catch (deleteErr) {
    console.warn(`⚠️ Failed to clean up temporary file ${fileId} in Mistral storage:`, deleteErr.message);
  }
}

/**
 * Fallback: Use Mistral vision chat to extract text from image
 */
async function extractTextViaChat(dataUri, apiKey = process.env.MISTRAL_API_KEY) {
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
      timeout: 25000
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

module.exports = { extractTextFromImage };
