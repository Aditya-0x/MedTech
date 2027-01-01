const axios = require('axios');

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'your', 'can', 'this', 'that',
  'with', 'have', 'has', 'had', 'was', 'were', 'will', 'would', 'could', 'should',
  'may', 'might', 'must', 'shall', 'from', 'they', 'them', 'their', 'there', 'here',
  'when', 'where', 'what', 'which', 'who', 'whom', 'whose', 'why', 'how', 'all',
  'any', 'some', 'each', 'every', 'both', 'few', 'more', 'most', 'other', 'such',
  'than', 'too', 'very', 'just', 'only', 'also', 'even', 'still', 'back', 'after',
  'before', 'during', 'while', 'since', 'until', 'again', 'once', 'ever', 'never',
  'always', 'often', 'rarely', 'sometimes', 'usually', 'generally', 'typically',
  'commonly', 'frequently', 'occasionally', 'does', 'did', 'into', 'about', 'over',
  'under', 'between', 'among', 'through', 'because', 'been', 'being', 'make', 'makes',
  'made', 'making', 'cause', 'causes', 'caused', 'causing', 'cure', 'cures', 'cured',
  'curing', 'help', 'helps', 'helped', 'helping', 'prevent', 'prevents', 'prevented',
  'preventing', 'reduce', 'reduces', 'reduced', 'increase', 'increases', 'increased',
  'improve', 'improves', 'improved', 'lower', 'lowers', 'lowered', 'higher', 'high',
  'low', 'stop', 'stops', 'stopped', 'protect', 'protects', 'protected', 'boost',
  'boosts', 'boosted', 'treat', 'treats', 'treated', 'treatment', 'treatments',
  'claim', 'claims', 'claimed', 'study', 'studies', 'research', 'people', 'person',
  'patients', 'patient', 'doctor', 'doctors', 'health', 'healthy', 'medical', 'medicine',
  'medicines', 'medication', 'medications', 'clinical', 'trial', 'trials', 'therapy',
  'regular', 'regularly', 'daily', 'normal', 'normally', 'common', 'really', 'actually',
  'true', 'false', 'good', 'bad', 'best', 'better', 'worse', 'worst', 'take', 'taking',
  'taken', 'use', 'used', 'using', 'shows', 'show', 'showed', 'shown', 'showing',
  'found', 'lead', 'leads', 'leading', 'linked', 'associated', 'according', 'report',
  'reports', 'reported', 'say', 'says', 'said', 'prove', 'proves', 'proved', 'proven',
  'suggest', 'suggests', 'suggested', 'indicate', 'indicates', 'indicated', 'risk',
  'risks', 'effect', 'effects', 'effective', 'safe', 'unsafe', 'dangerous', 'harmful',
  'work', 'works', 'worked', 'working', 'get', 'gets', 'getting', 'give', 'gives',
  'given', 'keep', 'keeps', 'become', 'becomes', 'know', 'known', 'think', 'thinks',
  'need', 'needs', 'want', 'wants', 'new', 'old', 'many', 'much', 'less', 'least',
  'same', 'different', 'day', 'days', 'week', 'weeks', 'month', 'months', 'year',
  'years', 'time', 'times', 'morning', 'night', 'hour', 'hours', 'dose', 'doses',
  'dosage', 'recall', 'recalls', 'recalled', 'alert', 'alerts', 'safety', 'warning',
  'warnings', 'drug', 'drugs', 'pill', 'pills', 'tablet', 'tablets', 'capsule', 'capsules'
]);

function extractFdaKeywords(claimText) {
  if (!claimText || typeof claimText !== 'string') {
    return [];
  }

  const seen = new Set();
  const keywords = [];
  const tokens = claimText
    .toLowerCase()
    .replace(/[^\w\s-]/g, ' ')
    .split(/\s+/);

  for (const raw of tokens) {
    const word = raw.replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '');
    if (word.length >= 3 && !/^\d+$/.test(word) && !STOP_WORDS.has(word) && !seen.has(word)) {
      seen.add(word);
      keywords.push(word);
      if (keywords.length >= 3) break;
    }
  }
  return keywords;
}

function formatFdaDate(rawDate) {
  if (typeof rawDate === 'string' && /^\d{8}$/.test(rawDate)) {
    return `${rawDate.substring(0, 4)}-${rawDate.substring(4, 6)}-${rawDate.substring(6, 8)}`;
  }
  return 'N/A';
}

/**
 * Searches OpenFDA Drug Enforcement reports for active recalls or manufacturing alerts.
 * @param {string} claimText
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<Array>} List of recalls / safety alerts
 */
async function searchFdaAlerts(claimText, options = {}) {
  if (!claimText || typeof claimText !== 'string' || claimText.trim().length < 5) {
    return [];
  }

  const { signal } = options || {};
  const keywords = extractFdaKeywords(claimText);
  if (keywords.length === 0) return [];

  // Search across generic name, brand name, product description, and recall reason
  const searchQuery = keywords
    .map(kw =>
      `(openfda.generic_name:"${kw}"+OR+openfda.brand_name:"${kw}"+OR+product_description:"${kw}"+OR+reason_for_recall:"${kw}")`
    )
    .join('+OR+');

  try {
    console.log(`🔎 Querying OpenFDA for: "${keywords.join(', ')}"...`);
    const url = `https://api.fda.gov/drug/enforcement.json?search=${searchQuery}&limit=2`;
    const response = await axios.get(url, {
      timeout: 10000,
      ...(signal ? { signal } : {}),
    });
    const results = response.data?.results || [];

    const alerts = results.map(rec => ({
      recallNumber: rec.recall_number || 'N/A',
      productDescription: rec.product_description || 'Unknown Product',
      reasonForRecall: rec.reason_for_recall || 'No reason provided',
      classification: rec.classification || 'Class III',
      recallInitiationDate: formatFdaDate(rec.recall_initiation_date),
      recallingFirm: rec.recalling_firm || 'Unknown Firm',
      status: rec.status || 'Ongoing'
    }));

    console.log(`✅ Loaded ${alerts.length} OpenFDA drug alerts.`);
    return alerts;
  } catch (err) {
    // OpenFDA returns 404 when no recalls match the query
    if (err.response?.status === 404) {
      console.log('⚠️ No matching FDA recall warnings found.');
      return [];
    }
    console.error('❌ OpenFDA service error:', err.message);
    throw err;
  }
}

module.exports = { searchFdaAlerts, extractFdaKeywords };
