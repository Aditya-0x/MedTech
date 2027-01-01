const axios = require('axios');

/**
 * Medical phrase patterns for smarter keyword extraction.
 * Sorted longest-first during matching so full phrases match before abbreviations.
 */
const MEDICAL_PHRASES = [
  'chronic obstructive pulmonary disease',
  'attention deficit hyperactivity disorder',
  'generalized anxiety disorder',
  'obsessive compulsive disorder',
  'post-traumatic stress disorder',
  'amyotrophic lateral sclerosis',
  'inflammatory bowel disease',
  'autism spectrum disorder',
  'transient ischemic attack',
  'obstructive sleep apnea',
  'end stage renal disease',
  'coronary artery disease',
  'cerebrovascular accident',
  'major depressive disorder',
  'iron deficiency anemia',
  'chronic kidney disease',
  'deep vein thrombosis',
  'myocardial infarction',
  'vitamin d deficiency',
  'rheumatoid arthritis',
  'gestational diabetes',
  'cardiovascular disease',
  'high blood pressure',
  'pulmonary embolism',
  'psoriatic arthritis',
  'ulcerative colitis',
  'parkinson\'s disease',
  'alzheimer\'s disease',
  'multiple sclerosis',
  'colorectal cancer',
  'type 2 diabetes',
  'type 1 diabetes',
  'prostate cancer',
  'bipolar disorder',
  'hyperthyroidism',
  'hypothyroidism',
  'crohn\'s disease',
  'thyroid disease',
  'blood pressure',
  'osteoarthritis',
  'heart disease',
  'breast cancer',
  'heart attack',
  'heart failure',
  'hypertension',
  'hepatitis b',
  'hepatitis c',
  'lung cancer',
  'sleep apnea',
  'sars-cov-2',
  'long covid',
  'coronavirus',
  'melanoma',
  'leukemia',
  'lymphoma',
  'dementia',
  'covid-19',
  'stroke',
  'copd',
  'ptsd',
  'adhd',
  'esrd',
  'aids',
  'ibd',
  'als',
  'ocd',
  'asd',
  'ckd',
  'hiv',
  'tia',
  'dvt',
  'ms',
  'pe',
];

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
  'cause', 'causes', 'caused', 'cure', 'cures', 'cured', 'help', 'helps', 'helped',
  'prevent', 'prevents', 'prevented', 'reduce', 'reduces', 'increase', 'increases',
  'treat', 'treats', 'treatment', 'claim', 'claims', 'study', 'studies', 'research',
  'people', 'person', 'patients', 'patient', 'doctor', 'doctors', 'health', 'medical',
  'medicine', 'daily', 'really', 'actually', 'true', 'false', 'good', 'bad', 'best',
  'take', 'taking', 'taken', 'use', 'used', 'using', 'shows', 'show', 'found', 'lead',
  'leads', 'linked', 'associated', 'according', 'report', 'reports', 'new', 'high', 'low'
]);

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extract medical keywords/phrases from claim text for PubMed search using whole-word boundaries.
 */
function extractMedicalKeywords(claimText) {
  if (!claimText || typeof claimText !== 'string') return '';

  let workingText = claimText.toLowerCase();
  const foundPhrases = [];
  const seenTerms = new Set();

  // Sort longest-first so multi-word phrases win before short abbreviations
  const sortedPhrases = [...MEDICAL_PHRASES].sort((a, b) => b.length - a.length);

  for (const phrase of sortedPhrases) {
    const regex = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, 'gi');
    if (regex.test(workingText)) {
      if (!seenTerms.has(phrase)) {
        foundPhrases.push(phrase);
        seenTerms.add(phrase);
      }
      // Blank out matched phrase spans so component words aren't duplicated as single tokens
      workingText = workingText.replace(regex, ' ');
    }
  }

  const remainingWords = [];
  const rawTokens = workingText.replace(/[^\w\s-]/g, ' ').split(/\s+/);
  for (const token of rawTokens) {
    const clean = token.replace(/^-+|-+$/g, '');
    if (clean.length >= 3 && !STOP_WORDS.has(clean) && !seenTerms.has(clean)) {
      seenTerms.add(clean);
      remainingWords.push(clean);
      if (remainingWords.length >= 5) break;
    }
  }

  const allTerms = [...foundPhrases, ...remainingWords].slice(0, 5);
  if (allTerms.length === 0) return '';
  const queryParts = allTerms.map(term => (term.includes(' ') ? `"${term}"` : term));
  return queryParts.length === 1 ? queryParts[0] : `(${queryParts.join(' OR ')})`;
}

const HTML_ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

/**
 * Strip HTML tags and decode common HTML entities in PubMed paper titles.
 */
function cleanPaperTitle(rawTitle) {
  if (!rawTitle || typeof rawTitle !== 'string') return 'Untitled Medical Study';
  const cleaned = rawTitle
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:amp|lt|gt|quot|#39);/gi, entity => HTML_ENTITIES[entity.toLowerCase()] || entity)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.$/, '');
  return cleaned || 'Untitled Medical Study';
}

/**
 * Searches PubMed for peer-reviewed literature matching keywords.
 * @param {string} claimText
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<Array>} List of relevant research papers
 */
async function searchPubMed(claimText, options = {}) {
  if (!claimText || typeof claimText !== 'string' || claimText.trim().length < 5) {
    return [];
  }

  const { signal } = options || {};
  const cleanedQuery = extractMedicalKeywords(claimText);
  if (!cleanedQuery) {
    console.log('⚠️ No valid medical keywords extracted for PubMed search.');
    return [];
  }

  const apiKey = process.env.NCBI_API_KEY?.trim();
  const headers = { 'User-Agent': 'MedVerifyPro/1.0' };
  const requestConfig = {
    headers,
    timeout: 10000,
    ...(signal ? { signal } : {}),
  };

  console.log(`🔎 Querying PubMed: "${cleanedQuery}"...`);
  const searchResponse = await axios.get('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi', {
    ...requestConfig,
    params: {
      db: 'pubmed',
      term: cleanedQuery,
      retmode: 'json',
      retmax: 3,
      ...(apiKey ? { api_key: apiKey } : {}),
    },
  });
  const idList = searchResponse.data?.esearchresult?.idlist || [];

  if (idList.length === 0) {
    console.log('⚠️ No PubMed articles matched search terms.');
    return [];
  }

  const summaryResponse = await axios.get('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi', {
    ...requestConfig,
    params: {
      db: 'pubmed',
      id: idList.join(','),
      retmode: 'json',
      ...(apiKey ? { api_key: apiKey } : {}),
    },
  });
  const results = summaryResponse.data?.result || {};

  const papers = idList.map(pmid => {
    const doc = results[pmid];
    if (!doc) return null;

    const journal = doc.source || 'PubMed Article';
    const year = doc.pubdate ? doc.pubdate.split(' ')[0] : 'N/A';
    const authorsList = doc.authors || [];
    const authors = authorsList.length > 0
      ? authorsList.slice(0, 3).map(a => a.name).join(', ') + (authorsList.length > 3 ? ' et al.' : '')
      : 'Unknown Authors';

    return {
      title: cleanPaperTitle(doc.title),
      authors,
      journal,
      year,
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      pmid
    };
  }).filter(p => p !== null);

  console.log(`✅ Loaded ${papers.length} PubMed articles.`);
  return papers;
}

module.exports = { searchPubMed, extractMedicalKeywords };
