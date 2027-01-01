const axios = require('axios');

const HEALTHFINDER_BASE = 'https://odphp.health.gov/myhealthfinder/api/v4';

const TOPICS = [
  'diabetes', 'heart disease', 'cancer', 'obesity', 'exercise',
  'smoking', 'alcohol', 'mental health', 'depression', 'anxiety',
  'vaccine', 'blood pressure', 'cholesterol', 'stroke', 'nutrition',
  'diet', 'sleep', 'stress', 'pregnancy', 'vitamins', 'supplements',
  'flu', 'covid', 'virus', 'infection', 'allergy', 'asthma',
  'kidney', 'liver', 'bone', 'joint', 'pain', 'headache', 'migraine'
];

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extract search keywords from claim text using whole-word boundary matching.
 */
function extractKeywords(claimText) {
  if (!claimText || typeof claimText !== 'string') {
    return [];
  }

  const text = claimText.toLowerCase();
  const matched = TOPICS.filter(topic => {
    const pattern = new RegExp(`\\b${escapeRegExp(topic)}\\b`, 'i');
    return pattern.test(text);
  });

  return matched.slice(0, 3);
}

/**
 * Allow only valid http(s) URLs; return null otherwise.
 */
function sanitizeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * Strip HTML tags and decode common HTML entities into plain text.
 */
function stripHtml(html) {
  if (!html || typeof html !== 'string') return '';
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&[a-z0-9#]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract a readable summary from a MyHealthfinder v4 topic resource.
 * Supports v4 `Sections.section` as well as legacy `MainContent.Content`.
 */
function extractSummary(topic) {
  try {
    if (!topic) return '';

    // MyHealthfinder v4 schema: topic.Sections.section[] -> { Title, Content, Description }
    const v4Sections = topic.Sections?.section || topic.Sections?.Section;
    if (Array.isArray(v4Sections) && v4Sections.length > 0) {
      for (const sec of v4Sections) {
        const raw = sec?.Content || sec?.Description || sec?.Title || '';
        const cleaned = stripHtml(raw);
        if (cleaned) {
          return cleaned.slice(0, 400);
        }
      }
    }

    // Legacy fallback: topic.MainContent.Content[].Items.Item[]
    const legacySections = topic.MainContent?.Content || [];
    if (Array.isArray(legacySections) && legacySections.length > 0) {
      const items = legacySections[0]?.Items?.Item || [];
      if (items.length > 0) {
        const raw = items[0].Description || items[0].Title || '';
        const cleaned = stripHtml(raw);
        if (cleaned) {
          return cleaned.slice(0, 400);
        }
      }
    }

    return topic.Title || '';
  } catch {
    return topic?.Title || '';
  }
}

/**
 * Search MyHealthfinder by keyword and return topic content
 */
async function searchTopics(keyword, options = {}) {
  const { signal } = options || {};
  try {
    const response = await axios.get(`${HEALTHFINDER_BASE}/topicsearch.json`, {
      params: {
        keyword,
        lang: 'en'
      },
      timeout: 8000,
      ...(signal ? { signal } : {}),
    });

    const result = response.data?.Result;
    if (!result) return [];

    const rawResources = result.Resources?.Resource || [];
    const topics = Array.isArray(rawResources) ? rawResources : [rawResources];

    return topics.slice(0, 2).map(topic => ({
      title: topic.Title,
      category: topic.Categories || 'General Health',
      content: extractSummary(topic),
      url: sanitizeHttpUrl(topic.AccessibleVersion || topic.HealthfinderUrl || topic.MainContent?.Content?.[0]?.CallToAction?.[0]?.Url),
      source: 'MyHealthfinder (ODPHP / HHS)'
    }));
  } catch (err) {
    if (err.response?.status === 404) {
      return [];
    }
    throw err;
  }
}

/**
 * Get evidence-based recommendations from MyHealthfinder relevant to a claim
 * @param {string} claimText
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<Array>}
 */
async function getHealthRecommendations(claimText, options = {}) {
  const keywords = extractKeywords(claimText);
  if (keywords.length === 0) {
    return [];
  }

  const allResults = [];
  const errors = [];

  await Promise.all(
    keywords.map(async (kw) => {
      try {
        const results = await searchTopics(kw, options);
        allResults.push(...results);
      } catch (err) {
        errors.push(err);
      }
    })
  );

  if (allResults.length === 0 && errors.length === keywords.length) {
    throw errors[0];
  }

  const seen = new Set();
  return allResults.filter(item => {
    if (!item.title || seen.has(item.title)) return false;
    seen.add(item.title);
    return true;
  }).slice(0, 5);
}

module.exports = { getHealthRecommendations, extractKeywords, extractSummary };
