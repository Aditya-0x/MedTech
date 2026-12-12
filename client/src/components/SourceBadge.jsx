import React from 'react';

const SOURCE_CONFIG = {
  'WHO GHO': {
    label: 'WHO GHO',
    icon: '🌐',
    classes: 'text-cyan-700 dark:text-cyan-300 bg-cyan-500/10 border-cyan-500/25'
  },
  'MyHealthfinder': {
    label: 'MyHealthfinder',
    icon: '🏥',
    classes: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/25'
  },
  'Gemini 4 Hydrogen': {
    label: 'Gemini 4 Hydrogen',
    icon: '🤖',
    classes: 'text-primary bg-primary/10 border-primary/25'
  },
  'Mistral OCR': {
    label: 'Mistral OCR',
    icon: '👁',
    classes: 'text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/25'
  }
};

function formatGeminiModelLabel(rawType) {
  const cleaned = rawType.replace(/^google\s+/i, '').trim();
  const formatted = cleaned
    .split(/[-\s]+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (lower === 'gemini') return 'Gemini';
      if (lower === 'hydrogen') return 'Hydrogen';
      if (lower === 'flash') return 'Flash';
      if (lower === 'pro') return 'Pro';
      if (lower === 'lite') return 'Lite';
      if (lower === 'ai') return 'AI';
      if (/^[a-z]/.test(lower)) return lower.charAt(0).toUpperCase() + lower.slice(1);
      return word;
    })
    .join(' ');

  return formatted || 'Gemini 4 Hydrogen';
}

export default function SourceBadge({ type }) {
  const normalizedType = typeof type === 'string' ? type.trim() : '';
  const lower = normalizedType.toLowerCase();
  let config = SOURCE_CONFIG[normalizedType];

  if (!config) {
    if (lower.includes('pubmed')) {
      config = {
        label: 'PubMed Literature',
        icon: '📚',
        classes: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/25'
      };
    } else if (lower.includes('clinicaltrials')) {
      config = {
        label: 'ClinicalTrials.gov',
        icon: '🔬',
        classes: 'text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/25'
      };
    } else if (lower.includes('openfda') || lower.includes('fda')) {
      config = {
        label: 'OpenFDA Alerts',
        icon: '⚠️',
        classes: 'text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/25'
      };
    } else if (lower.includes('who')) {
      config = SOURCE_CONFIG['WHO GHO'];
    } else if (lower.includes('healthfinder') || lower.includes('odphp')) {
      config = SOURCE_CONFIG['MyHealthfinder'];
    } else if (lower.includes('mistral')) {
      config = SOURCE_CONFIG['Mistral OCR'];
    } else if (lower.includes('gemini')) {
      config = {
        label: formatGeminiModelLabel(normalizedType),
        icon: '🤖',
        classes: 'text-primary bg-primary/10 border-primary/25'
      };
    } else {
      config = {
        label: normalizedType || 'Clinical Source',
        icon: '📄',
        classes: 'text-on-surface-variant bg-surface-variant/60 border-outline-variant/50'
      };
    }
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-body text-xs font-medium whitespace-nowrap border ${config.classes}`}
      title={`Data source: ${config.label}`}
    >
      <span>{config.icon}</span>
      {config.label}
    </span>
  );
}
