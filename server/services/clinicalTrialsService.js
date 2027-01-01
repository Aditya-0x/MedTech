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
  'commonly', 'frequently', 'occasionally', 'is', 'in', 'on', 'to', 'of', 'at',
  'by', 'or', 'as', 'an', 'if', 'no', 'so', 'it', 'its', 'we', 'he', 'she', 'my',
  'me', 'us', 'am', 'be', 'do', 'go', 'up', 'out', 'off', 'own', 'our', 'now',
  'vs', 'dr', 'mr', 'hi', 'ok', 'yet', 'per', 'via', 'does', 'did', 'into', 'about',
  'over', 'under', 'between', 'among', 'through', 'because', 'been', 'being',
  'make', 'makes', 'made', 'making', 'cause', 'causes', 'caused', 'causing',
  'cure', 'cures', 'cured', 'curing', 'help', 'helps', 'helped', 'helping',
  'prevent', 'prevents', 'prevented', 'preventing', 'reduce', 'reduces', 'reduced',
  'increase', 'increases', 'increased', 'improve', 'improves', 'improved',
  'lower', 'lowers', 'lowered', 'higher', 'high', 'low', 'stop', 'stops', 'stopped',
  'protect', 'protects', 'protected', 'boost', 'boosts', 'boosted', 'treat', 'treats',
  'treated', 'treatment', 'treatments', 'claim', 'claims', 'claimed', 'study', 'studies',
  'research', 'people', 'person', 'patients', 'patient', 'doctor', 'doctors', 'health',
  'healthy', 'medical', 'medicine', 'clinical', 'trial', 'trials', 'regular', 'regularly',
  'daily', 'normal', 'normally', 'common', 'really', 'actually', 'true', 'false',
  'good', 'bad', 'best', 'better', 'worse', 'worst', 'take', 'taking', 'taken',
  'use', 'used', 'using', 'shows', 'show', 'showed', 'shown', 'showing', 'found',
  'lead', 'leads', 'leading', 'linked', 'associated', 'according', 'report', 'reports',
  'reported', 'say', 'says', 'said', 'prove', 'proves', 'proved', 'proven', 'suggest',
  'suggests', 'suggested', 'indicate', 'indicates', 'indicated', 'risk', 'risks',
  'effect', 'effects', 'effective', 'safe', 'unsafe', 'dangerous', 'harmful', 'work',
  'works', 'worked', 'working', 'get', 'gets', 'getting', 'give', 'gives', 'given',
  'keep', 'keeps', 'become', 'becomes', 'know', 'known', 'think', 'thinks', 'need',
  'needs', 'want', 'wants', 'new', 'old', 'many', 'much', 'less', 'least', 'same',
  'different', 'day', 'days', 'week', 'weeks', 'month', 'months', 'year', 'years',
  'time', 'times', 'morning', 'night', 'hour', 'hours'
]);

function extractSearchTerms(claimText) {
  if (!claimText || typeof claimText !== 'string') {
    return '';
  }

  const seen = new Set();
  const terms = [];
  const tokens = claimText
    .toLowerCase()
    .replace(/[^\w\s-]/g, ' ')
    .split(/\s+/);

  for (const raw of tokens) {
    const word = raw.replace(/^-+|-+$/g, '');
    if (word.length >= 2 && !/^\d+$/.test(word) && !STOP_WORDS.has(word) && !seen.has(word)) {
      seen.add(word);
      terms.push(word);
      if (terms.length >= 5) break;
    }
  }
  return terms.join(' ');
}

/**
 * Searches ClinicalTrials.gov (v2 API) for matching active/completed clinical trials.
 * @param {string} claimText
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<Array>} List of related clinical trials
 */
async function searchClinicalTrials(claimText, options = {}) {
  if (!claimText || typeof claimText !== 'string' || claimText.trim().length < 5) {
    return [];
  }

  const { signal } = options || {};
  const cleanedQuery = extractSearchTerms(claimText);
  if (!cleanedQuery) {
    return [];
  }

  try {
    console.log(`🔎 Querying ClinicalTrials.gov: "${cleanedQuery}"...`);
    const response = await axios.get('https://clinicaltrials.gov/api/v2/studies', {
      params: {
        'query.term': cleanedQuery,
        pageSize: 3,
      },
      timeout: 10000,
      ...(signal ? { signal } : {}),
    });
    const studies = response.data?.studies || [];

    const trials = studies.map(study => {
      const proto = study.protocolSection;
      if (!proto) return null;

      const nctId = proto.identificationModule?.nctId;
      if (!nctId) return null;

      const title = proto.identificationModule?.officialTitle
        || proto.identificationModule?.briefTitle
        || 'Clinical Study';

      const status = proto.statusModule?.overallStatus || 'Unknown';
      const phases = proto.designModule?.phases || [];
      const phaseStr = phases.length > 0 ? phases.join(', ') : 'Not Applicable';
      const conditions = proto.conditionsModule?.conditions || [];

      return {
        nctId,
        title: title.replace(/\.$/, ''),
        status: status.replace(/_/g, ' '),
        phase: phaseStr.replace(/_/g, ' '),
        conditions: conditions.slice(0, 3),
        url: `https://clinicaltrials.gov/study/${nctId}`
      };
    }).filter(t => t !== null);

    console.log(`✅ Loaded ${trials.length} ClinicalTrials studies.`);
    return trials;
  } catch (err) {
    if (err.response?.status === 404) {
      return [];
    }
    console.error('❌ ClinicalTrials service error:', err.message);
    throw err;
  }
}

module.exports = { searchClinicalTrials, extractSearchTerms };
