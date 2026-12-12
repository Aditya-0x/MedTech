import React, { useEffect, useRef } from 'react';
import SourceBadge from './SourceBadge';

function isSafeHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

export default function ResultCard({
  result,
  onReset,
  isAuthenticated,
  isSaved,
  isSaving = false,
  onSave,
  onSignInRequired
}) {
  const containerRef = useRef(null);
  const followerRef = useRef(null);
  const rafIdRef = useRef(null);

  // Interactive magnifying glass follower using refs and cancelling pending rAF frames
  useEffect(() => {
    const container = containerRef.current;
    const follower = followerRef.current;
    if (!container || !follower) return;

    follower.style.pointerEvents = 'none';

    const handleMouseMove = (e) => {
      follower.style.display = 'flex';
      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
      }
      rafIdRef.current = requestAnimationFrame(() => {
        if (followerRef.current) {
          followerRef.current.style.transform = `translate(${x - 32}px, ${y - 32}px)`;
        }
        rafIdRef.current = null;
      });
    };

    const handleMouseLeave = () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      follower.style.display = 'none';
    };

    container.addEventListener('mousemove', handleMouseMove);
    container.addEventListener('mouseleave', handleMouseLeave);

    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      container.removeEventListener('mousemove', handleMouseMove);
      container.removeEventListener('mouseleave', handleMouseLeave);
    };
  }, [result]);

  if (!result) return null;

  const verdict = result.verdict?.verdict || 'UNVERIFIED';
  const confidence = Math.max(0, Math.min(100, Number(result.verdict?.confidence ?? result.confidence ?? 0) || 0));
  const headline = result.verdict?.headline || '';
  const keyFacts = Array.isArray(result.verdict?.keyFacts) ? result.verdict.keyFacts : [];
  const warnings = Array.isArray(result.verdict?.warnings) ? result.verdict.warnings : [];
  const relatedTopics = Array.isArray(result.verdict?.relatedTopics) ? result.verdict.relatedTopics : [];

  const pubmedList = Array.isArray(result.sources?.pubmed)
    ? result.sources.pubmed
    : (Array.isArray(result.verdict?.bibliography?.pubmed) ? result.verdict.bibliography.pubmed : []);
  const clinicalTrialsList = Array.isArray(result.sources?.clinicalTrials)
    ? result.sources.clinicalTrials
    : (Array.isArray(result.verdict?.bibliography?.clinicalTrials) ? result.verdict.bibliography.clinicalTrials : []);
  const fdaAlertsList = Array.isArray(result.sources?.fdaAlerts)
    ? result.sources.fdaAlerts
    : (Array.isArray(result.verdict?.bibliography?.fdaAlerts) ? result.verdict.bibliography.fdaAlerts : []);
  const whoSources = Array.isArray(result.sources?.who) ? result.sources.who : [];
  const healthfinderSources = Array.isArray(result.sources?.healthfinder) ? result.sources.healthfinder : [];

  const totalSources =
    pubmedList.length +
    clinicalTrialsList.length +
    fdaAlertsList.length +
    whoSources.length +
    healthfinderSources.length;

  const rawDate = result.savedAt || result.meta?.timestamp;
  const parsedDate = rawDate ? new Date(rawDate) : null;
  const dateStr = parsedDate && !Number.isNaN(parsedDate.getTime())
    ? parsedDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    : 'Recently';

  const geminiSourceEntry = Array.isArray(result.meta?.dataSourcesQueried)
    ? result.meta.dataSourcesQueried.find((item) => typeof item === 'string' && item.toLowerCase().includes('gemini'))
    : null;
  const modelUsed = result.meta?.modelUsed || result.verdict?._modelUsed || geminiSourceEntry || null;

  return (
    <div className="w-full max-w-6xl mx-auto flex flex-col items-center animate-fade-in-up" id="result-card">

      {/* Verification Header / Hero */}
      <section className="w-full max-w-5xl flex flex-col items-center text-center mb-10">

        <div className="inline-flex items-center gap-3 px-6 py-2 rounded-full bg-primary-fixed border border-outline/10 mb-6">
          <span className="material-symbols-outlined text-primary text-xl" style={{ fontVariationSettings: "'FILL' 1" }}>
            {verdict === 'TRUE' ? 'verified' : verdict === 'FALSE' ? 'cancel' : 'warning'}
          </span>
          <span className="font-body font-bold text-sm tracking-widest uppercase text-on-primary-fixed">
            {verdict} Consensus ({confidence}%)
          </span>
        </div>

        <h1 className="font-headline text-3xl md:text-4xl lg:text-5xl text-on-background leading-tight mb-4 max-w-4xl">
          "{result.claim}"
        </h1>

        {headline && (
          <p className="font-body text-lg md:text-xl text-on-surface-variant leading-relaxed mb-5 max-w-3xl">
            {headline}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-center gap-3 text-on-surface-variant font-body text-sm mb-6">
          <span className="flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[18px]">calendar_today</span> Analyzed {dateStr}
          </span>
          <span className="w-1 h-1 rounded-full bg-outline-variant"></span>
          <span className="flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[18px]">source</span> {totalSources} Sources Queried
          </span>
          {modelUsed && (
            <>
              <span className="w-1 h-1 rounded-full bg-outline-variant"></span>
              <SourceBadge type={modelUsed} />
            </>
          )}
          {result.ocrExtracted && (
            <SourceBadge type="Mistral OCR" />
          )}
        </div>

        <div className="flex flex-wrap justify-center gap-4">
          <button
            type="button"
            className="bg-primary-container text-white px-6 py-2 rounded-full font-body text-sm font-semibold hover:bg-primary-container/90 transition-colors"
            onClick={onReset}
          >
            Verify Another Claim
          </button>
          {isAuthenticated ? (
            <button
              type="button"
              className={`px-6 py-2 rounded-full font-body text-sm font-semibold transition-colors border ${isSaved ? 'bg-surface-container-highest text-on-surface-variant border-outline-variant cursor-default' : 'bg-surface text-primary border-primary hover:bg-primary/5 disabled:opacity-60'}`}
              onClick={onSave}
              disabled={isSaved || isSaving}
            >
              {isSaving ? '⏳ Saving...' : isSaved ? '✓ Saved to History' : '📥 Save to History'}
            </button>
          ) : (
            <button
              type="button"
              className="px-6 py-2 rounded-full font-body text-sm font-semibold transition-colors border bg-surface text-primary border-primary hover:bg-primary/5"
              onClick={onSignInRequired}
            >
              📥 Save to History (Sign In)
            </button>
          )}
        </div>
      </section>

      {/* Detailed Breakdown Grid */}
      <section className="w-full relative">
        <div className="flex items-center justify-between border-b border-outline-variant/60 pb-4 mb-6">
          <h2 className="font-headline text-3xl text-on-surface">Evidence Breakdown</h2>
          <p className="font-body text-sm text-on-surface-variant flex items-center gap-2">
            <span className="material-symbols-outlined text-primary text-[18px]">travel_explore</span> Explore the data
          </p>
        </div>

        {/* The interactive container */}
        <div ref={containerRef} className="relative w-full cursor-crosshair pb-12" id="evidence-container">

          <div
            ref={followerRef}
            className="pointer-events-none absolute hidden items-center justify-center w-16 h-16 bg-surface-container-low/60 border border-outline-variant/40 rounded-full backdrop-blur-md z-50 transition-transform duration-75 ease-out shadow-[0_4px_20px_rgba(58,48,42,0.08)]"
            id="mag-glass-follower"
          >
            <span className="material-symbols-outlined text-primary text-2xl" style={{ fontVariationSettings: "'FILL' 0" }}>search_insights</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">

            {/* Card 1: Detailed Explanation */}
            <article className="col-span-1 lg:col-span-2 bg-surface-container-lowest border border-outline/10 rounded-lg p-8 lg:p-12 hover:border-primary/30 transition-colors duration-500">
              <div className="flex justify-between items-start mb-8">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-secondary-container text-on-secondary-container">
                  <span className="material-symbols-outlined" style={{ fontVariationSettings: "'FILL' 1" }}>biotech</span>
                </div>
                <span className="font-body text-xs font-bold text-primary tracking-wider uppercase bg-primary-fixed px-3 py-1 rounded-full">
                  {confidence > 80 ? 'High Confidence' : confidence > 50 ? 'Moderate Confidence' : 'Low Confidence'}
                </span>
              </div>
              <h3 className="font-headline text-2xl text-on-surface mb-4">Contextual Analysis</h3>
              <p className="font-body text-on-surface-variant leading-relaxed mb-6">
                {result.verdict?.explanation || 'No clinical synthesis details available.'}
              </p>
              <div className="w-full h-1 bg-surface-variant rounded-full overflow-hidden">
                <div className="h-full bg-primary rounded-full transition-all duration-1000" style={{ width: `${confidence}%` }}></div>
              </div>
              <p className="font-body text-xs text-secondary mt-3 text-right">{confidence}% Certainty Alignment</p>

              {relatedTopics.length > 0 && (
                <div className="mt-6 pt-5 border-t border-outline-variant/30">
                  <p className="font-body text-xs font-bold uppercase tracking-wider text-secondary mb-2.5">Related Clinical Topics</p>
                  <div className="flex flex-wrap gap-2">
                    {relatedTopics.map((topic, idx) => (
                      <span
                        key={idx}
                        className="px-3 py-1 rounded-full bg-surface-container text-on-surface-variant font-body text-xs border border-outline-variant/40"
                      >
                        {topic}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </article>

            {/* Card 2: Key Facts / Nuance */}
            <article className="col-span-1 bg-surface-container-lowest border border-outline/10 rounded-lg p-8 hover:border-primary/30 transition-colors duration-500 flex flex-col justify-between">
              <div>
                <div className="mb-6">
                  <span className="material-symbols-outlined text-tertiary text-3xl" style={{ fontVariationSettings: "'FILL' 0" }}>balance</span>
                </div>
                <h3 className="font-headline text-xl text-on-surface mb-3">Key Facts & Nuance</h3>
                <ul className="font-body text-sm text-on-surface-variant leading-relaxed mb-6 space-y-3">
                  {keyFacts.length > 0 ? (
                    keyFacts.slice(0, 5).map((fact, idx) => (
                      <li key={idx} className="flex gap-2">
                        <span className="text-primary">•</span>
                        <span>{fact}</span>
                      </li>
                    ))
                  ) : (
                    <li>No key facts extracted.</li>
                  )}
                </ul>
              </div>
            </article>

            {/* Card 3: Warnings (If any) */}
            {warnings.length > 0 && (
              <article className="col-span-1 bg-error-container/30 border border-error/20 rounded-lg p-8 hover:border-error/50 transition-colors duration-500">
                <div className="mb-6">
                  <span className="material-symbols-outlined text-error text-3xl" style={{ fontVariationSettings: "'FILL' 0" }}>warning</span>
                </div>
                <h3 className="font-headline text-xl text-on-surface mb-3">Safety Warnings</h3>
                <ul className="font-body text-sm text-on-surface-variant leading-relaxed space-y-2">
                  {warnings.map((warn, idx) => (
                    <li key={idx} className="text-on-error-container">{warn}</li>
                  ))}
                </ul>
              </article>
            )}

            {/* Card 4: Source Quality Matrix */}
            <article className={`bg-surface-container-lowest border border-outline/10 rounded-lg p-8 hover:border-primary/30 transition-colors duration-500 relative overflow-hidden group ${warnings.length > 0 ? 'col-span-1 md:col-span-2 lg:col-span-2' : 'col-span-1 md:col-span-2 lg:col-span-3'}`}>
              <div className="absolute inset-0 bg-gradient-to-br from-surface-container-low to-transparent opacity-50 pointer-events-none"></div>
              <h3 className="font-headline text-xl text-on-surface mb-6 relative z-10">Source Matrix</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-6 relative z-10 mb-6">
                <div>
                  <p className="font-body text-xs text-secondary mb-1">PubMed Lit</p>
                  <p className="font-headline text-2xl text-on-surface">{pubmedList.length}</p>
                </div>
                <div>
                  <p className="font-body text-xs text-secondary mb-1">Clinical Trials</p>
                  <p className="font-headline text-2xl text-on-surface">{clinicalTrialsList.length}</p>
                </div>
                <div>
                  <p className="font-body text-xs text-secondary mb-1">WHO Data</p>
                  <p className="font-headline text-2xl text-on-surface">{whoSources.length}</p>
                </div>
                <div>
                  <p className="font-body text-xs text-secondary mb-1">MyHealthfinder</p>
                  <p className="font-headline text-2xl text-on-surface">{healthfinderSources.length}</p>
                </div>
                <div>
                  <p className="font-body text-xs text-secondary mb-1">OpenFDA Alerts</p>
                  <p className="font-headline text-2xl text-on-surface">{fdaAlertsList.length}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 relative z-10">
                {pubmedList.length > 0 && <SourceBadge type="PubMed" />}
                {clinicalTrialsList.length > 0 && <SourceBadge type="ClinicalTrials" />}
                {whoSources.length > 0 && <SourceBadge type="WHO GHO" />}
                {healthfinderSources.length > 0 && <SourceBadge type="MyHealthfinder" />}
                {fdaAlertsList.length > 0 && <SourceBadge type="OpenFDA" />}
              </div>
            </article>

          </div>
        </div>
      </section>

      {/* PubMed Academic Literature */}
      {pubmedList.length > 0 && (
        <section className="w-full max-w-6xl mt-8 pb-12">
          <h2 className="font-headline text-2xl text-on-surface mb-6 border-b border-outline-variant/60 pb-2">Academic Literature (PubMed)</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {pubmedList.slice(0, 4).map((paper, idx) => (
              <div key={idx} className="bg-surface-container-lowest border border-outline/10 rounded-lg p-6 hover:border-primary/30 transition-colors">
                <div className="font-body text-xs text-secondary mb-2">📅 {paper.year || 'N/A'} · {paper.journal || 'PubMed'}</div>
                <h4 className="font-headline text-lg text-on-surface mb-2 leading-snug">{paper.title}</h4>
                {paper.authors && <div className="font-body text-sm text-on-surface-variant mb-4 line-clamp-2">By {paper.authors}</div>}
                {isSafeHttpUrl(paper.url) && (
                  <a href={paper.url} target="_blank" rel="noopener noreferrer" className="font-body text-sm text-primary hover:underline">
                    View on PubMed ↗
                  </a>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Clinical Trials */}
      {clinicalTrialsList.length > 0 && (
        <section className="w-full max-w-6xl mt-4 pb-12">
          <h2 className="font-headline text-2xl text-on-surface mb-6 border-b border-outline-variant/60 pb-2">Clinical Trials (ClinicalTrials.gov)</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {clinicalTrialsList.slice(0, 4).map((trial, idx) => (
              <div key={trial.nctId || idx} className="bg-surface-container-lowest border border-outline/10 rounded-lg p-6 hover:border-primary/30 transition-colors">
                <div className="flex flex-wrap items-center gap-2 font-body text-xs text-secondary mb-2">
                  {trial.nctId && <span className="font-bold text-primary">{trial.nctId}</span>}
                  {trial.status && <span>· {trial.status}</span>}
                  {trial.phase && <span>· {trial.phase}</span>}
                </div>
                <h4 className="font-headline text-lg text-on-surface mb-2 leading-snug">{trial.title}</h4>
                {Array.isArray(trial.conditions) && trial.conditions.length > 0 && (
                  <div className="font-body text-xs text-on-surface-variant mb-3">
                    Conditions: {trial.conditions.join(', ')}
                  </div>
                )}
                {isSafeHttpUrl(trial.url) && (
                  <a href={trial.url} target="_blank" rel="noopener noreferrer" className="font-body text-sm text-primary hover:underline">
                    View Trial ↗
                  </a>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* OpenFDA Safety Alerts & Recalls */}
      {fdaAlertsList.length > 0 && (
        <section className="w-full max-w-6xl mt-4 pb-12">
          <h2 className="font-headline text-2xl text-on-surface mb-6 border-b border-outline-variant/60 pb-2">OpenFDA Safety Alerts & Recalls</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {fdaAlertsList.slice(0, 4).map((alert, idx) => (
              <div key={alert.recallNumber || idx} className="bg-error-container/15 border border-error/25 rounded-lg p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 font-body text-xs mb-2">
                  <span className="font-bold text-error">Recall #{alert.recallNumber || 'N/A'}</span>
                  <span className="px-2.5 py-0.5 rounded-full bg-surface-container text-on-surface-variant border border-outline-variant/40">
                    {[alert.classification, alert.status].filter(Boolean).join(' · ') || 'Alert'}
                  </span>
                </div>
                <h4 className="font-headline text-lg text-on-surface mb-2 leading-snug">{alert.productDescription}</h4>
                {alert.reasonForRecall && (
                  <p className="font-body text-sm text-on-surface-variant mb-3 leading-relaxed">
                    {alert.reasonForRecall}
                  </p>
                )}
                <div className="font-body text-xs text-secondary flex flex-wrap gap-3">
                  {alert.recallingFirm && <span>Firm: {alert.recallingFirm}</span>}
                  {alert.recallInitiationDate && alert.recallInitiationDate !== 'N/A' && (
                    <span>Initiated: {alert.recallInitiationDate}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* WHO Global Health Observatory */}
      {whoSources.length > 0 && (
        <section className="w-full max-w-6xl mt-4 pb-12">
          <h2 className="font-headline text-2xl text-on-surface mb-6 border-b border-outline-variant/60 pb-2">WHO Global Health Observatory</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {whoSources.slice(0, 6).map((item, idx) => {
              const formattedValue = item.value !== null && item.value !== undefined && !Number.isNaN(Number(item.value))
                ? Number(item.value).toFixed(2)
                : (item.value ?? 'N/A');
              return (
                <div key={idx} className="bg-surface-container-lowest border border-outline/10 rounded-lg p-6 hover:border-primary/30 transition-colors">
                  <div className="font-body text-xs text-secondary mb-2">
                    🌐 {item.country || 'Global'}{item.year ? ` · ${item.year}` : ''}
                  </div>
                  <h4 className="font-headline text-lg text-on-surface mb-2 leading-snug">{item.name || item.indicator}</h4>
                  <p className="font-body text-sm text-primary font-semibold">Indicator Value: {formattedValue}</p>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* MyHealthfinder Guidelines */}
      {healthfinderSources.length > 0 && (
        <section className="w-full max-w-6xl mt-4 pb-12">
          <h2 className="font-headline text-2xl text-on-surface mb-6 border-b border-outline-variant/60 pb-2">MyHealthfinder Guidelines (ODPHP)</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {healthfinderSources.slice(0, 4).map((topic, idx) => (
              <div key={idx} className="bg-surface-container-lowest border border-outline/10 rounded-lg p-6 hover:border-primary/30 transition-colors">
                {topic.category && <div className="font-body text-xs text-secondary mb-2">🏥 {topic.category}</div>}
                <h4 className="font-headline text-lg text-on-surface mb-2 leading-snug">{topic.title}</h4>
                {topic.content && (
                  <p className="font-body text-sm text-on-surface-variant mb-4 line-clamp-3 leading-relaxed">
                    {topic.content}
                  </p>
                )}
                {isSafeHttpUrl(topic.url) && (
                  <a href={topic.url} target="_blank" rel="noopener noreferrer" className="font-body text-sm text-primary hover:underline">
                    Read Guideline ↗
                  </a>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Extracted Text (Optional) */}
      {result.ocrExtracted && (
        <div className="w-full max-w-3xl mx-auto mt-4 mb-24 bg-surface-container-lowest rounded-lg p-6 border border-outline/10">
          <h4 className="font-headline text-lg text-on-surface mb-2">OCR Extracted Text</h4>
          <p className="font-body text-sm text-on-surface-variant whitespace-pre-wrap">{result.ocrExtracted}</p>
        </div>
      )}

    </div>
  );
}
