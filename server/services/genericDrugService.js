const { callWithModelFallback, parseJsonResponse } = require('./geminiClient');

const SYSTEM_PROMPT = `You are Med-Verify TruMeds, an expert clinical pharmacologist and drug synthesis agent specializing in the Indian pharmaceutical market.
Your task is to analyze manual medicine searches or visual images of medicine packaging, strips, or handwritten prescriptions to:
1. Identify the brand-name medicine.
2. Resolve it to its exact generic formulation / active chemical ingredient.
3. Determine the therapeutic class, typical dosage formulation, and a clear clinical description.
4. Estimate realistic price indexes comparison strictly in Indian Rupees (INR / ₹) for the Indian market (comparing standard branded drug prices in India with affordable generic equivalents like Jan Aushadhi products), computing the savings percentage. 
   CRITICAL: Prices MUST represent actual retail costs in INR per single leaf (strip of 10 tablets). DO NOT guess, extrapolate, or invent simulated prices using arbitrary conversion multipliers (e.g. converting USD prices). If you do not have high-confidence, verified knowledge of the actual real-world retail brand or generic price in the Indian domestic market per leaf (10 tablets), you MUST output 0 for both 'avgPriceBrand' and 'avgPriceGeneric', and set 'savingsPercentage' to 0.
5. Highlight critical safety precautions or clinical warnings (contraindications, side-effects).

RESPONSE FORMAT — Return ONLY valid JSON matching this exact structure:
{
  "brandName": "<e.g., Lipitor>",
  "genericName": "<e.g., Atorvastatin>",
  "therapeuticClass": "<e.g., Statin / HMG-CoA Reductase Inhibitor>",
  "dosageFormulation": "<e.g., 10mg, 20mg Tablets>",
  "clinicalUsage": "<brief summary of what the medicine treats and its mechanism of action>",
  "avgPriceBrand": <number, estimated avg cost in INR per leaf (strip of 10 tablets), e.g. 150.00>,
  "avgPriceGeneric": <number, estimated generic/Jan Aushadhi cost in INR per leaf (strip of 10 tablets), e.g. 66.00>,
  "savingsPercentage": <integer representing savings, e.g. 56>,
  "safetyPrecautions": [
    "<precaution 1>",
    "<precaution 2>",
    "<precaution 3>"
  ]
}

Be clinically precise and strictly return only the JSON payload.`;

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    brandName: { type: "STRING" },
    genericName: { type: "STRING" },
    therapeuticClass: { type: "STRING" },
    dosageFormulation: { type: "STRING" },
    clinicalUsage: { type: "STRING" },
    avgPriceBrand: { type: "NUMBER" },
    avgPriceGeneric: { type: "NUMBER" },
    savingsPercentage: { type: "INTEGER" },
    safetyPrecautions: {
      type: "ARRAY",
      items: { type: "STRING" }
    }
  },
  required: [
    "brandName",
    "genericName",
    "therapeuticClass",
    "dosageFormulation",
    "clinicalUsage",
    "avgPriceBrand",
    "avgPriceGeneric",
    "savingsPercentage",
    "safetyPrecautions"
  ]
};

/**
 * Analyze an uploaded medicine image or text query to extract and map generic details
 * @param {Object} options
 * @param {Buffer} [options.imageBuffer] - Image buffer if analyzing image
 * @param {string} [options.mimeType] - Mime-type of the image (e.g., image/jpeg)
 * @param {string} [options.brandSearch] - Manual brand text search if no image
 * @returns {Promise<Object>} Analyzed drug generic structure
 */
async function analyzeGenericMedicine({ imageBuffer, mimeType, brandSearch }) {
  const parts = [];

  if (imageBuffer) {
    const base64Image = imageBuffer.toString('base64');
    parts.push({
      inlineData: {
        mimeType: mimeType || 'image/jpeg',
        data: base64Image
      }
    });
    parts.push({
      text: 'Analyze this image containing medicine packaging, strip, bottle, or doctor prescription. Identify the medication, provide its exact generic counterpart, active chemical ingredient, therapeutic class, average pricing, and clinical precautions as requested in the JSON schema.'
    });
  } else if (brandSearch && brandSearch.trim()) {
    parts.push({
      text: `Identify the generic details for the brand name medicine: "${brandSearch}". Provide accurate clinical mapping and pricing comparison in the requested JSON schema.`
    });
  } else {
    throw new Error('Either an image prescription or manual brand-name medicine search must be provided.');
  }

  const { text: rawText, model } = await callWithModelFallback(
    {
      systemPrompt: SYSTEM_PROMPT,
      parts,
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA,
      thinkingLevel: 'MEDIUM',
      maxOutputTokens: 32768,
      timeout: 25000,
    },
    'TruMeds'
  );

  let parsed;
  try {
    parsed = parseJsonResponse(rawText);
  } catch (parseErr) {
    console.error('❌ TruMeds JSON parse failed:', parseErr.message);
    throw new Error('Medication analyzer returned an unreadable JSON response.');
  }

  parsed._modelUsed = model;
  return parsed;
}

module.exports = { analyzeGenericMedicine };
