const axios = require('axios');
const { TtlCache } = require('../utils/ttlCache');

const WHO_BASE = 'https://ghoapi.azureedge.net/api';
const indicatorInfoCache = new TtlCache({
  defaultTtlMs: 24 * 60 * 60 * 1000,
  maxEntries: 200,
});

// Verified WHO Global Health Observatory (GHO) indicator codes mapped to clinical keywords
const KEYWORD_INDICATOR_MAP = {
  // Diabetes & Blood Sugar
  'diabetes': ['NCD_GLUC_04', 'NCD_BMI_30A'],
  'insulin': ['NCD_GLUC_04'],
  'blood sugar': ['NCD_GLUC_04'],
  'glucose': ['NCD_GLUC_04'],
  'type 2 diabetes': ['NCD_GLUC_04', 'NCD_BMI_30A'],
  'type 1 diabetes': ['NCD_GLUC_04'],

  // Obesity & Weight
  'obesity': ['NCD_BMI_30A', 'NCD_BMI_PLUS1A'],
  'overweight': ['NCD_BMI_25A', 'NCD_BMI_PLUS1A'],
  'bmi': ['NCD_BMI_30A'],
  'weight': ['NCD_BMI_30A'],
  'weight loss': ['NCD_BMI_30A'],
  'weight gain': ['NCD_BMI_30A'],

  // Heart Disease & Cardiovascular (NCDMORT3070 = premature NCD CVD/cancer/diabetes/respiratory mortality; BP_04 = raised BP; NCD_CHOL_MEANTOTALCHOL_A = cholesterol)
  'heart': ['NCDMORT3070', 'BP_04'],
  'cardiovascular': ['NCDMORT3070', 'BP_04'],
  'blood pressure': ['BP_04', 'NCDMORT3070'],
  'hypertension': ['BP_04'],
  'cholesterol': ['NCD_CHOL_MEANTOTALCHOL_A', 'NCDMORT3070'],
  'stroke': ['NCDMORT3070', 'BP_04'],
  'heart disease': ['NCDMORT3070', 'BP_04'],
  'heart attack': ['NCDMORT3070'],
  'myocardial infarction': ['NCDMORT3070'],
  'heart failure': ['NCDMORT3070'],
  'coronary artery disease': ['NCDMORT3070'],
  'atrial fibrillation': ['NCDMORT3070'],

  // Cancer
  'cancer': ['NCDMORT3070', 'CANCERSURVIVAL_BREASTCANCER'],
  'tumor': ['NCDMORT3070'],
  'breast cancer': ['CANCERSURVIVAL_BREASTCANCER'],

  // Smoking & Tobacco
  'smoking': ['TOBACCO_0000000192'],
  'tobacco': ['TOBACCO_0000000192'],
  'cigarette': ['TOBACCO_0000000192'],
  'vaping': ['TOBACCO_0000000192'],
  'e-cigarette': ['TOBACCO_0000000192'],

  // Vaccines & Immunization
  'vaccine': ['WHS4_100', 'MCV2'],
  'vaccination': ['WHS4_100', 'MCV2'],
  'immunization': ['WHS4_100', 'MCV2'],
  'measles': ['MCV2'],
  'polio': ['WHS4_544'],

  // Mental Health & Suicide
  'depression': ['SDGSUICIDE', 'MH_12'],
  'suicide': ['SDGSUICIDE', 'MH_12'],

  // Alcohol
  'alcohol': ['SA_0000001400', 'SA_0000001462'],
  'alcoholism': ['SA_0000001462'],

  // Exercise & Physical Activity
  'exercise': ['NCD_PAC'],
  'physical activity': ['NCD_PAC'],
  'sedentary': ['NCD_PAC'],
  'fitness': ['NCD_PAC'],

  // Infectious Diseases
  'malaria': ['MALARIA_EST_DEATHS'],
  'hiv': ['HIV_0000000007'],
  'aids': ['HIV_0000000007'],
  'tuberculosis': ['MDG_0000000020', 'WHS4_543'],

  // Life Expectancy & Premature NCD Mortality
  'mortality': ['NCDMORT3070', 'WHOSIS_000001'],
  'life expectancy': ['WHOSIS_000001', 'WHOSIS_000002'],

  // COVID-19 & Coronavirus
  // Note: WHO GHO OData API does not host general-population COVID-19 case/death series;
  // map to global life expectancy and premature NCD/chronic respiratory mortality context.
  'covid': ['WHOSIS_000001', 'NCDMORT3070'],
  'covid-19': ['WHOSIS_000001', 'NCDMORT3070'],
  'coronavirus': ['WHOSIS_000001', 'NCDMORT3070'],
  'sars-cov-2': ['WHOSIS_000001', 'NCDMORT3070'],

  // Chronic Respiratory (covered by NCD premature mortality indicator)
  'copd': ['NCDMORT3070'],
  'chronic respiratory': ['NCDMORT3070'],
};

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extract relevant WHO indicator codes from claim text using whole-word boundaries.
 */
function extractIndicators(claimText) {
  if (!claimText || typeof claimText !== 'string') {
    return [];
  }

  const lower = claimText.toLowerCase();
  const indicators = new Set();

  // Match longer phrases before single keywords
  const sortedEntries = Object.entries(KEYWORD_INDICATOR_MAP)
    .sort((a, b) => b[0].length - a[0].length);

  for (const [keyword, codes] of sortedEntries) {
    const pattern = new RegExp(`\\b${escapeRegExp(keyword)}\\b`, 'i');
    if (pattern.test(lower)) {
      codes.forEach(code => indicators.add(code));
    }
  }

  return [...indicators].slice(0, 4);
}

/**
 * Fetch WHO GHO data for a specific indicator (latest global values).
 * Returns [] on 404 (not found), and rethrows transient/network/5xx errors.
 */
async function fetchIndicatorData(indicatorCode, options = {}) {
  const { signal } = options || {};
  const requestConfig = {
    timeout: 8000,
    ...(signal ? { signal } : {}),
  };

  try {
    const url = `${WHO_BASE}/${indicatorCode}?$filter=SpatialDim eq 'GLOBAL' or SpatialDim eq null&$top=5&$orderby=TimeDim desc`;
    const response = await axios.get(url, requestConfig);
    const data = response.data?.value || [];

    if (data.length === 0) {
      const fallback = await axios.get(`${WHO_BASE}/${indicatorCode}?$top=3&$orderby=TimeDim desc`, requestConfig);
      return fallback.data?.value || [];
    }
    return data;
  } catch (err) {
    if (err.response?.status === 404) {
      return [];
    }
    throw err;
  }
}

/**
 * Get indicator metadata (name, description), cached in memory for 24h.
 */
async function getIndicatorInfo(indicatorCode, options = {}) {
  const { signal } = options || {};
  const cached = indicatorInfoCache.get(indicatorCode);
  if (cached !== undefined) {
    return cached;
  }

  const load = async () => {
    try {
      const response = await axios.get(`${WHO_BASE}/Indicator?$filter=IndicatorCode eq '${indicatorCode}'`, {
        timeout: 6000,
        ...(signal ? { signal } : {}),
      });
      const info = response.data?.value?.[0] || {};
      return {
        code: indicatorCode,
        name: info.IndicatorName || indicatorCode,
        language: info.Language || 'EN'
      };
    } catch (err) {
      const status = err.response?.status;
      if (status && status >= 400 && status < 500 && status !== 429) {
        return { code: indicatorCode, name: indicatorCode };
      }
      throw err;
    }
  };

  if (signal) {
    const info = await load();
    indicatorInfoCache.set(indicatorCode, info);
    return info;
  }

  return indicatorInfoCache.getOrLoad(indicatorCode, load);
}

/**
 * Query WHO GHO for relevant statistics based on claim text
 * @param {string} claimText
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<Array>} - Array of data points with context
 */
async function queryWHOData(claimText, options = {}) {
  const { signal } = options || {};
  const indicators = extractIndicators(claimText);
  if (indicators.length === 0) {
    return [];
  }

  const results = [];
  const errors = [];

  await Promise.all(
    indicators.map(async (code) => {
      try {
        const [info, data] = await Promise.all([
          getIndicatorInfo(code, { signal }).catch(() => ({ code, name: code })),
          fetchIndicatorData(code, { signal })
        ]);

        if (data.length > 0) {
          const relevant = data.slice(0, 2).map(d => ({
            indicator: info.name,
            code,
            value: d.NumericValue,
            year: d.TimeDim,
            country: d.SpatialDim || 'Global',
            source: 'WHO Global Health Observatory'
          }));
          results.push(...relevant);
        }
      } catch (err) {
        errors.push(err);
      }
    })
  );

  // Surface outage to circuit breaker when all indicator calls fail with network/5xx errors
  if (results.length === 0 && errors.length === indicators.length) {
    throw errors[0];
  }

  return results;
}

module.exports = { queryWHOData, extractIndicators };
