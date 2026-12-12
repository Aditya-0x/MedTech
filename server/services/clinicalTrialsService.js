const axios = require('axios');

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'your', 'can', 'this', 'that',
  'with', 'have', 'has', 'had', 'was', 'were', 'will', 'would', 'could', 'should',
  'may', 'might', 'must', 'shall', 'from', 'they', 'them', 'their', 'there', 'here',
  'when', 'where', 'what', 'which', 'who', 'whom', 'whose', 'why', 'how', 'all',
  'any', 'some', 'each', 'every', 'both', 'few', 'more', 'most', 'other', 'such',
  'than', 'too', 'very', 'just', 'only', 'also', 'even', 'still', 'is', 'in', 'on',
  'to', 'of', 'at', 'by', 'or', 'as', 'an', 'if', 'no', 'so', 'it', 'we', 'he',
  'be', 'do', 'go', 'up', 'does', 'did', 'into', 'about', 'over', 'under', 'between',
  'among', 'through', 'because', 'been', 'being', 'make', 'makes', 'cause', 'causes',
  'caused', 'cure', 'cures', 'cured', 'help', 'helps', 'helped', 'prevent', 'prevents',
  'prevented', 'reduce', 'reduces', 'increase', 'increases', 'claim', 'claims',
  'study', 'studies', 'people', 'patients', 'patient', 'doctor', 'doctors', 'daily',
  'really', 'actually', 'true', 'false', 'good', 'bad', 'best', 'take', 'taking', 'taken',
  'use', 'used', 'using', 'shows', 'show', 'found', 'lead', 'leads', 'linked'
]);

function extractSearchTerms(claimText) {
  const seen = new Set();
  const terms = [];
  const tokens = claimText
    .toLowerCase()
    .replace(/[^\w\s-]/g, ' ')
    .split(/\s+/);

  for (const raw of tokens) {
    const word = raw.replace(/^-+|-+$/g, '');
    if (word.length >= 2 && !STOP_WORDS.has(word) && !seen.has(word)) {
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
 * @returns {Promise<Array>} List of related clinical trials
 */
async function searchClinicalTrials(claimText) {
  if (!claimText || claimText.trim().length < 5) {
    return [];
  }

  const cleanedQuery = extractSearchTerms(claimText);
  if (!cleanedQuery) {
    return [];
  }

  try {
    console.log(`🔎 Querying ClinicalTrials.gov: "${cleanedQuery}"...`);
    const url = `https://clinicaltrials.gov/api/v2/studies?query.term=${encodeURIComponent(cleanedQuery)}&pageSize=3`;
    const response = await axios.get(url, { timeout: 10000 });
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
