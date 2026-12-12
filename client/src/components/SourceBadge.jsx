import React from 'react';

const SOURCE_CONFIG = {
  'WHO GHO': {
    label: 'WHO GHO',
    dot: 'bg-cyan-500 dark:bg-cyan-400',
    classes: 'text-cyan-800 dark:text-cyan-300 bg-cyan-500/10 border-cyan-500/20',
  },
  MyHealthfinder: {
    label: 'MyHealthfinder',
    dot: 'bg-emerald-500 dark:bg-emerald-400',
    classes: 'text-emerald-800 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/20',
  },
  'Gemini 4 Hydrogen': {
    label: 'Gemini 4 Hydrogen',
    dot: 'bg-primary dark:bg-primary-fixed',
    classes: 'text-primary dark:text-primary-fixed bg-primary/10 border-primary/20',
  },
  'Mistral OCR': {
    label: 'Mistral OCR',
    dot: 'bg-amber-500 dark:bg-amber-400',
    classes: 'text-amber-800 dark:text-amber-300 bg-amber-500/10 border-amber-500/20',
  },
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
        dot: 'bg-emerald-500 dark:bg-emerald-400',
        classes: 'text-emerald-800 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/20',
      };
    } else if (lower.includes('clinicaltrials')) {
      config = {
        label: 'ClinicalTrials.gov',
        dot: 'bg-rose-500 dark:bg-rose-400',
        classes: 'text-rose-800 dark:text-rose-300 bg-rose-500/10 border-rose-500/20',
      };
    } else if (lower.includes('openfda') || lower.includes('fda')) {
      config = {
        label: 'OpenFDA Alerts',
        dot: 'bg-amber-500 dark:bg-amber-400',
        classes: 'text-amber-800 dark:text-amber-300 bg-amber-500/10 border-amber-500/20',
      };
    } else if (lower.includes('who')) {
      config = SOURCE_CONFIG['WHO GHO'];
    } else if (lower.includes('healthfinder') || lower.includes('odphp')) {
      config = SOURCE_CONFIG.MyHealthfinder;
    } else if (lower.includes('mistral')) {
      config = SOURCE_CONFIG['Mistral OCR'];
    } else if (lower.includes('gemini')) {
      config = {
        label: formatGeminiModelLabel(normalizedType),
        dot: 'bg-primary dark:bg-primary-fixed',
        classes: 'text-primary dark:text-primary-fixed bg-primary/10 border-primary/20',
      };
    } else {
      config = {
        label: normalizedType || 'Clinical Source',
        dot: 'bg-on-surface-variant',
        classes: 'text-on-surface-variant dark:text-white/75 bg-black/[0.04] dark:bg-white/[0.06] border-black/[0.08] dark:border-white/[0.1]',
      };
    }
  }

  return (
    <span
      className={`inline-flex items-center gap-2 px-3 py-1 rounded-full font-ui text-[11.5px] font-medium tracking-[-0.01em] whitespace-nowrap border backdrop-blur-md ${config.classes}`}
      title={`Data source: ${config.label}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${config.dot}`} aria-hidden="true" />
      <span>{config.label}</span>
    </span>
  );
}
