import React, { useEffect, useState } from 'react';
import SourceBadge from './SourceBadge';
import Tooltip from './Tooltip';
import { formatShortDate } from '../utils/formatters';
import {
  BookmarkIcon,
  CheckCircleIcon,
  ExternalArrowIcon,
  ShieldAlertIcon,
} from './GlassPrimitives';

const VALID_TABS = ['overview', 'takeaways', 'sources'];

function normalizeTab(tab) {
  return VALID_TABS.includes(tab) ? tab : 'overview';
}

function isSafeHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

const VERDICT_META = {
  TRUE: {
    label: 'Verified True',
    dot: 'bg-emerald-500 dark:bg-primary-fixed',
    text: 'text-emerald-700 dark:text-primary-fixed',
    bar: 'linear-gradient(90deg, #006b58 0%, #50dcbc 100%)',
  },
  FALSE: {
    label: 'Refuted / False',
    dot: 'bg-rose-500 dark:bg-rose-400',
    text: 'text-rose-700 dark:text-rose-300',
    bar: 'linear-gradient(90deg, #be123c 0%, #fb7185 100%)',
  },
  MISLEADING: {
    label: 'Misleading',
    dot: 'bg-amber-500 dark:bg-amber-400',
    text: 'text-amber-700 dark:text-amber-300',
    bar: 'linear-gradient(90deg, #b45309 0%, #fbbf24 100%)',
  },
};

export default function ResultCard({
  result,
  isAuthenticated,
  isSaved,
  isSaving = false,
  onSave,
  onSignInRequired,
  initialTab = 'overview',
  onTabChange = null,
}) {
  const [activeTab, setActiveTab] = useState(() => normalizeTab(initialTab));
  const [copiedAnswer, setCopiedAnswer] = useState(false);

  useEffect(() => {
    setActiveTab(normalizeTab(initialTab));
  }, [initialTab]);

  if (!result) return null;

  const verdict = (result.verdict?.verdict || 'UNVERIFIED').toUpperCase();
  const verdictMeta = VERDICT_META[verdict] || {
    label: `${verdict.charAt(0)}${verdict.slice(1).toLowerCase()}`,
    dot: 'bg-amber-500 dark:bg-amber-400',
    text: 'text-amber-700 dark:text-amber-300',
    bar: 'linear-gradient(90deg, #b45309 0%, #fbbf24 100%)',
  };

  const confidence = Math.max(
    0,
    Math.min(100, Number(result.verdict?.confidence ?? result.confidence ?? 0) || 0)
  );
  const headline = result.verdict?.headline || '';
  const explanation = result.verdict?.explanation || 'No summary available.';
  const keyFacts = Array.isArray(result.verdict?.keyFacts) ? result.verdict.keyFacts : [];
  const warnings = Array.isArray(result.verdict?.warnings) ? result.verdict.warnings : [];
  const relatedTopics = Array.isArray(result.verdict?.relatedTopics) ? result.verdict.relatedTopics : [];

  const pubmedList = Array.isArray(result.sources?.pubmed)
    ? result.sources.pubmed
    : Array.isArray(result.verdict?.bibliography?.pubmed)
      ? result.verdict.bibliography.pubmed
      : [];
  const clinicalTrialsList = Array.isArray(result.sources?.clinicalTrials)
    ? result.sources.clinicalTrials
    : Array.isArray(result.verdict?.bibliography?.clinicalTrials)
      ? result.verdict.bibliography.clinicalTrials
      : [];
  const fdaAlertsList = Array.isArray(result.sources?.fdaAlerts)
    ? result.sources.fdaAlerts
    : Array.isArray(result.verdict?.bibliography?.fdaAlerts)
      ? result.verdict.bibliography.fdaAlerts
      : [];
  const whoSources = Array.isArray(result.sources?.who) ? result.sources.who : [];
  const healthfinderSources = Array.isArray(result.sources?.healthfinder) ? result.sources.healthfinder : [];

  const totalSources =
    pubmedList.length +
    clinicalTrialsList.length +
    fdaAlertsList.length +
    whoSources.length +
    healthfinderSources.length;

  const activeSourceBadges = [
    pubmedList.length > 0 && 'PubMed',
    clinicalTrialsList.length > 0 && 'ClinicalTrials',
    whoSources.length > 0 && 'WHO GHO',
    healthfinderSources.length > 0 && 'MyHealthfinder',
    fdaAlertsList.length > 0 && 'OpenFDA',
  ].filter(Boolean);

  const rawDate = result.savedAt || result.meta?.timestamp;
  const dateStr = formatShortDate(rawDate);

  const geminiSourceEntry = Array.isArray(result.meta?.dataSourcesQueried)
    ? result.meta.dataSourcesQueried.find(
        (item) => typeof item === 'string' && item.toLowerCase().includes('gemini')
      )
    : null;
  const modelUsed = result.meta?.modelUsed || result.verdict?._modelUsed || geminiSourceEntry || null;

  const handleCopySummary = () => {
    const copyText = [headline, explanation].filter(Boolean).join('\n\n');
    navigator.clipboard?.writeText(copyText).catch(() => {});
    setCopiedAnswer(true);
    setTimeout(() => setCopiedAnswer(false), 1600);
  };

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'takeaways', label: 'Takeaways' },
    { id: 'sources', label: `Sources${totalSources > 0 ? ` (${totalSources})` : ''}` },
  ];

  return (
    <article className="w-full flex flex-col gap-4 text-left animate-fade-in-up" id="result-card">
      {/* Subtle Top Context Line (matches Gemini "Saturday · Punjab") */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 font-ui text-xs text-on-surface-variant dark:text-white/60">
          <span className={`w-2 h-2 rounded-full shrink-0 ${verdictMeta.dot}`} aria-hidden="true" />
          <span className={`font-semibold ${verdictMeta.text}`}>{verdictMeta.label}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{confidence}% confidence</span>
          {dateStr && (
            <>
              <span aria-hidden="true">·</span>
              <span>{dateStr}</span>
            </>
          )}
        </div>

        {/* Save & Copy subtle icon-pill actions */}
        <div className="flex items-center gap-1.5">
          <Tooltip content={copiedAnswer ? 'Copied!' : 'Copy headline & summary'} position="top">
            <button
              type="button"
              onClick={handleCopySummary}
              title="Copy headline & summary"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-ui text-[11.5px] font-medium text-on-surface-variant dark:text-white/60 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <span>{copiedAnswer ? 'Copied' : 'Copy'}</span>
            </button>
          </Tooltip>

          {isAuthenticated ? (
            <Tooltip
              content={
                isSaved
                  ? 'Already saved to archive'
                  : isSaving
                    ? 'Saving report...'
                    : 'Save report to archive (+15 pts)'
              }
              position="top"
            >
              <button
                type="button"
                id="save-report-btn"
                onClick={onSave}
                disabled={isSaved || isSaving}
                title={
                  isSaved
                    ? 'Already saved to archive'
                    : isSaving
                      ? 'Saving report...'
                      : 'Save report to archive (+15 pts)'
                }
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-ui text-[11.5px] font-medium transition-colors cursor-pointer disabled:cursor-default ${
                  isSaved
                    ? 'text-primary dark:text-primary-fixed bg-primary/10 dark:bg-primary-fixed/10'
                    : 'text-on-surface-variant dark:text-white/65 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                }`}
              >
                {isSaved ? <CheckCircleIcon className="w-3.5 h-3.5" /> : <BookmarkIcon filled={isSaving} className="w-3.5 h-3.5" />}
                <span>{isSaving ? 'Saving...' : isSaved ? 'Saved' : 'Save'}</span>
              </button>
            </Tooltip>
          ) : (
            <Tooltip content="Sign in to save report" position="top">
              <button
                type="button"
                id="save-report-signin-btn"
                onClick={onSignInRequired}
                title="Sign in to save report"
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-ui text-[11.5px] font-medium text-on-surface-variant dark:text-white/65 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <BookmarkIcon className="w-3.5 h-3.5" />
                <span>Save</span>
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Hero Row: Clear Headline Answer + Segmented Inline Pill Tabs (mirrors `16°C | [Temperature|Precip|Wind]`) */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="flex-1 min-w-0">
          <h2 className="font-ui text-xl sm:text-2xl font-medium tracking-[-0.02em] text-on-surface dark:text-white leading-snug">
            {headline || `"${result.claim}"`}
          </h2>
        </div>

        {/* Segmented pill tabs */}
        <div className="inline-flex items-center gap-1 self-start md:self-auto shrink-0" role="tablist" aria-label="Result sections">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveTab(tab.id);
                  onTabChange?.(tab.id);
                }}
                className={`px-3.5 py-1.5 rounded-full font-ui text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-black/[0.07] dark:bg-white/[0.11] text-on-surface dark:text-white'
                    : 'text-on-surface-variant/75 dark:text-white/55 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.035] dark:hover:bg-white/[0.05]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Content directly on open canvas (no heavy bordered card boxes!) */}
      {activeTab === 'overview' && (
        <div className="flex flex-col gap-5 animate-fade-in-up">
          <p className="font-body text-[15px] sm:text-base text-on-surface/85 dark:text-white/80 leading-relaxed max-w-[66ch]">
            {explanation}
          </p>

          {/* Compact horizontal takeaway strip (mirrors Gemini 4pm | 5pm | 6pm clean open strip) */}
          {keyFacts.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-black/[0.06] dark:border-white/[0.08]">
              {keyFacts.slice(0, 3).map((fact, idx) => (
                <div key={idx} className="flex flex-col gap-1">
                  <span className="font-ui text-[11px] font-semibold text-primary dark:text-primary-fixed tabular-nums">
                    0{idx + 1}
                  </span>
                  <p className="font-body text-xs sm:text-[13px] text-on-surface-variant dark:text-white/70 leading-relaxed">
                    {fact}
                  </p>
                </div>
              ))}
            </div>
          )}

          {warnings.length > 0 && (
            <div className="pt-3 border-t border-rose-500/20 flex items-start gap-2.5 text-rose-700 dark:text-rose-300">
              <ShieldAlertIcon className="w-4 h-4 mt-0.5 shrink-0" />
              <p className="font-body text-xs sm:text-[13px] leading-relaxed">
                {warnings[0]}
              </p>
            </div>
          )}
        </div>
      )}

      {activeTab === 'takeaways' && (
        <div className="flex flex-col gap-5 pt-2 animate-fade-in-up">
          <div>
            <div className="flex items-center justify-between font-ui text-xs text-on-surface-variant dark:text-white/60 mb-2">
              <span>Evidence Alignment</span>
              <span className="font-semibold text-on-surface dark:text-white tabular-nums">{confidence}%</span>
            </div>
            <div className="w-full h-1.5 bg-black/[0.06] dark:bg-white/[0.08] rounded-full overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-700"
                style={{ width: `${confidence}%`, background: verdictMeta.bar }}
              />
            </div>
          </div>

          <ul className="space-y-3 font-body text-sm sm:text-[15px] text-on-surface-variant dark:text-white/75 leading-relaxed">
            {keyFacts.length > 0 ? (
              keyFacts.slice(0, 5).map((fact, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-primary dark:bg-primary-fixed mt-2 shrink-0" />
                  <span>{fact}</span>
                </li>
              ))
            ) : (
              <li className="text-on-surface-variant/65 dark:text-white/50">No extra takeaways listed.</li>
            )}
          </ul>

          {warnings.length > 0 && (
            <div className="rounded-2xl p-4 bg-rose-500/[0.06] dark:bg-rose-500/[0.08] border border-rose-500/20">
              <div className="flex items-center gap-2 mb-1.5 text-rose-700 dark:text-rose-300 font-ui text-xs font-semibold">
                <ShieldAlertIcon className="w-4 h-4" />
                <span>Precautions</span>
              </div>
              <ul className="font-body text-xs sm:text-sm text-rose-900/85 dark:text-rose-100/80 space-y-1">
                {warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {relatedTopics.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-2">
              {relatedTopics.map((topic, idx) => (
                <span
                  key={idx}
                  className="px-3 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] font-ui text-xs text-on-surface-variant dark:text-white/70"
                >
                  {topic}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'sources' && (
        <div className="flex flex-col gap-5 pt-2 animate-fade-in-up">
          {(activeSourceBadges.length > 0 || modelUsed) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {modelUsed && <SourceBadge type={modelUsed} />}
              {result.ocrExtracted && <SourceBadge type="Mistral OCR" />}
              {activeSourceBadges.map((badge) => (
                <SourceBadge key={badge} type={badge} />
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {pubmedList.slice(0, 4).map((paper, idx) => (
              <div
                key={`pm-${idx}`}
                className="p-4 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.07] flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="font-ui text-[11px] text-on-surface-variant/70 dark:text-white/50 mb-1">
                    PubMed · {paper.year || 'N/A'}
                  </div>
                  <p className="font-ui text-xs sm:text-[13px] font-medium text-on-surface dark:text-white leading-snug line-clamp-2">
                    {paper.title}
                  </p>
                </div>
                {isSafeHttpUrl(paper.url) && (
                  <a
                    href={paper.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-ui text-xs font-semibold text-primary dark:text-primary-fixed hover:underline"
                  >
                    <span>Read Study</span>
                    <ExternalArrowIcon />
                  </a>
                )}
              </div>
            ))}

            {clinicalTrialsList.slice(0, 2).map((trial, idx) => (
              <div
                key={`ct-${trial.nctId || idx}`}
                className="p-4 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.07] flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="font-ui text-[11px] text-primary dark:text-primary-fixed font-semibold mb-1">
                    {trial.nctId || 'Clinical Trial'}
                  </div>
                  <p className="font-ui text-xs sm:text-[13px] font-medium text-on-surface dark:text-white leading-snug line-clamp-2">
                    {trial.title}
                  </p>
                </div>
                {isSafeHttpUrl(trial.url) && (
                  <a
                    href={trial.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-ui text-xs font-semibold text-primary dark:text-primary-fixed hover:underline"
                  >
                    <span>View Trial</span>
                    <ExternalArrowIcon />
                  </a>
                )}
              </div>
            ))}

            {healthfinderSources.slice(0, 2).map((topic, idx) => (
              <div
                key={`hf-${idx}`}
                className="p-4 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.07] flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="font-ui text-[11px] text-on-surface-variant/70 dark:text-white/50 mb-1">
                    ODPHP Healthfinder
                  </div>
                  <p className="font-ui text-xs sm:text-[13px] font-medium text-on-surface dark:text-white leading-snug line-clamp-2">
                    {topic.title}
                  </p>
                </div>
                {isSafeHttpUrl(topic.url) && (
                  <a
                    href={topic.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-ui text-xs font-semibold text-primary dark:text-primary-fixed hover:underline"
                  >
                    <span>Read Guide</span>
                    <ExternalArrowIcon />
                  </a>
                )}
              </div>
            ))}

            {whoSources.slice(0, 2).map((item, idx) => {
              const formattedValue =
                item.value !== null && item.value !== undefined && !Number.isNaN(Number(item.value))
                  ? Number(item.value).toFixed(2)
                  : item.value ?? 'N/A';
              return (
                <div
                  key={`who-${idx}`}
                  className="p-4 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.07]"
                >
                  <div className="font-ui text-[11px] text-on-surface-variant/70 dark:text-white/50 mb-1">
                    WHO · {item.country || 'Global'} {item.year || ''}
                  </div>
                  <p className="font-ui text-xs sm:text-[13px] font-medium text-on-surface dark:text-white leading-snug line-clamp-2 mb-1">
                    {item.name || item.indicator}
                  </p>
                  <span className="font-ui text-xs text-primary dark:text-primary-fixed font-semibold tabular-nums">
                    Value: {formattedValue}
                  </span>
                </div>
              );
            })}
          </div>

          {fdaAlertsList.length > 0 && (
            <div className="p-4 rounded-2xl bg-rose-500/[0.05] border border-rose-500/20">
              <p className="font-ui text-xs font-semibold text-rose-700 dark:text-rose-300 mb-1">
                OpenFDA Alerts ({fdaAlertsList.length})
              </p>
              <p className="font-body text-xs text-on-surface-variant dark:text-white/70">
                {fdaAlertsList[0].productDescription}: {fdaAlertsList[0].reasonForRecall}
              </p>
            </div>
          )}

          {result.ocrExtracted && (
            <div className="p-4 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.07]">
              <p className="font-ui text-[11px] font-semibold uppercase tracking-[0.05em] text-on-surface-variant/65 dark:text-white/50 mb-1">
                Extracted Screenshot Text
              </p>
              <p className="font-body text-xs text-on-surface-variant dark:text-white/70 whitespace-pre-wrap">
                {result.ocrExtracted}
              </p>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
