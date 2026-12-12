import React, { useEffect, useMemo, useState } from 'react';

const WARM_MESSAGES = [
  { emoji: '☕', text: 'Brewing a warm cup of clarity for your peace of mind...' },
  { emoji: '🩺', text: 'Checking real clinical studies so you never have to guess.' },
  { emoji: '💛', text: 'Your health deserves patience, care, and honest answers.' },
  { emoji: '🌿', text: 'Sweeping confusing headlines aside for trusted science...' },
  { emoji: '🔬', text: 'Asking WHO, PubMed & ClinicalTrials.gov to weigh in.' },
  { emoji: '✨', text: 'Reading the fine print with sharp eyes & a caring heart.' },
  { emoji: '🫂', text: 'Turning complex medical jargon into calm, plain words...' },
  { emoji: '📚', text: 'Connecting peer-reviewed dots, one study at a time.' },
  { emoji: '🛡️', text: 'Protecting your privacy while checking every detail.' },
  { emoji: '🌤️', text: 'Polishing the facts until everything feels reassuring.' },
  { emoji: '🫶', text: 'Separating online rumors from caring, verified truth.' },
  { emoji: '🧭', text: 'Charting the clearest path to verified medical guidance.' },
];

const IMAGE_WARM_MESSAGES = [
  { emoji: '🖼️', text: 'Peeking gently through your image for clinical clues...' },
  { emoji: '🔍', text: 'Reading every small line carefully so nothing is missed.' },
];

/** Return a shallow Fisher-Yates shuffled copy so each check feels fresh. */
function shuffleItems(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Build ordered verification pipeline stages with expected dwell durations. */
function buildPipelineSteps(hasImage) {
  const steps = [];
  if (hasImage) {
    steps.push({
      id: 'ocr',
      icon: 'document_scanner',
      emoji: '👁️',
      label: 'Reading Your Image',
      activeText: 'Extracting medical text gently via OCR...',
      doneText: 'Image text captured cleanly',
      durationMs: 1800,
    });
  }
  steps.push(
    {
      id: 'zdr',
      icon: 'verified_user',
      emoji: '🛡️',
      label: 'Privacy Shield Active',
      activeText: 'Checking & scrubbing personal identifiers...',
      doneText: 'Personal info kept private',
      durationMs: 900,
    },
    {
      id: 'authorities',
      icon: 'health_and_safety',
      emoji: '🏥',
      label: 'Global Health Authorities',
      activeText: 'Consulting WHO & MyHealthfinder guidance...',
      doneText: 'Public health guidance gathered',
      durationMs: 2100,
    },
    {
      id: 'literature',
      icon: 'biotech',
      emoji: '📊',
      label: 'Medical Studies & Trials',
      activeText: 'Scanning PubMed, ClinicalTrials & OpenFDA...',
      doneText: 'Peer-reviewed evidence indexed',
      durationMs: 2500,
    },
    {
      id: 'synthesis',
      icon: 'auto_awesome',
      emoji: '✨',
      label: 'Bringing Up Your Answer',
      activeText: 'Weighing the evidence into a clear, caring summary...',
      doneText: 'Verdict ready!',
      durationMs: null,
    }
  );
  return steps;
}

/** Derive active index, per-step completion/progress, and smooth overall % from elapsed ms. */
function computeStageSnapshot(steps, elapsedMs) {
  let cursor = 0;
  let activeIndex = steps.length - 1;
  const states = steps.map((step, index) => {
    if (step.durationMs === null) {
      const tailElapsedSec = Math.max(0, (elapsedMs - cursor) / 1000);
      const active = elapsedMs >= cursor;
      // Asymptotically approaches 94% so the final AI synthesis stage stays alive smoothly
      const progress = active ? Math.round(94 - 84 * Math.exp(-tailElapsedSec / 3.8)) : 0;
      return { status: active ? 'active' : 'pending', progress };
    }

    const start = cursor;
    const end = cursor + step.durationMs;
    cursor = end;

    if (elapsedMs >= end) {
      return { status: 'completed', progress: 100 };
    }
    if (elapsedMs >= start) {
      activeIndex = index;
      const ratio = (elapsedMs - start) / step.durationMs;
      const eased = 1 - Math.pow(1 - ratio, 2.2);
      return { status: 'active', progress: Math.max(8, Math.round(eased * 96)) };
    }
    return { status: 'pending', progress: 0 };
  });

  const timedWeight = 78;
  const completedTimed = states.slice(0, -1).reduce((acc, s) => acc + s.progress, 0);
  const timedShare = steps.length > 1 ? (completedTimed / ((steps.length - 1) * 100)) * timedWeight : 0;
  const finalShare = (states[states.length - 1].progress / 100) * (100 - timedWeight);
  const overallPercent = Math.min(96, Math.max(4, Math.round(timedShare + finalShare)));

  return { activeIndex, states, overallPercent };
}

/** Friendly animated heart-pulse clinical companion emblem (pure SVG using CSS theme colors). */
function CareMascot() {
  return (
    <div className="relative w-28 h-28 flex items-center justify-center select-none" aria-hidden="true">
      {/* Breathing heartbeat aura */}
      <div
        className="absolute inset-0 rounded-full animate-heartbeat-glow pointer-events-none"
        style={{
          background:
            'radial-gradient(circle, color-mix(in srgb, var(--color-primary) 26%, transparent) 0%, color-mix(in srgb, var(--color-primary-container) 10%, transparent) 55%, transparent 74%)',
        }}
      />

      {/* Orbiting warm sparkles */}
      <div className="absolute inset-0 animate-orbit-slow pointer-events-none">
        <span className="absolute top-1 left-1/2 -translate-x-1/2 text-xs text-primary drop-shadow-sm">✦</span>
        <span className="absolute bottom-2 left-3 w-2 h-2 rounded-full bg-primary/60" />
        <span className="absolute top-6 right-1.5 w-1.5 h-1.5 rounded-full bg-primary-container/80" />
      </div>

      {/* Cute floating companion SVG */}
      <svg
        viewBox="0 0 120 120"
        className="relative z-10 w-24 h-24 animate-mascot-float drop-shadow-md"
        fill="none"
      >
        <defs>
          <linearGradient id="medVerifyMascotGrad" x1="20" y1="16" x2="100" y2="104" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="var(--color-primary-fixed)" />
            <stop offset="100%" stopColor="var(--color-primary-fixed-dim)" />
          </linearGradient>
          <linearGradient id="medVerifyGloss" x1="34" y1="22" x2="72" y2="62" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Rounded clinical-shield / plush capsule silhouette */}
        <path
          d="M60 15C79 15 95 25 97 44C99 66 87 90 60 101C33 90 21 66 23 44C25 25 41 15 60 15Z"
          fill="url(#medVerifyMascotGrad)"
          stroke="var(--color-primary)"
          strokeOpacity="0.35"
          strokeWidth="2.5"
        />

        {/* Soft specular gloss */}
        <ellipse cx="46" cy="31" rx="14" ry="7" transform="rotate(-24 46 31)" fill="url(#medVerifyGloss)" />

        {/* Tiny floating care heart badge above head */}
        <path
          d="M60 11.5C58.3 8.8 53.8 9.2 53.8 12.6C53.8 15.6 60 19.2 60 19.2C60 19.2 66.2 15.6 66.2 12.6C66.2 9.2 61.7 8.8 60 11.5Z"
          fill="#fb7185"
          stroke="var(--color-surface-container-lowest)"
          strokeWidth="1.4"
        />

        {/* Rosy cheeks */}
        <ellipse cx="40" cy="52.5" rx="5.5" ry="3.1" fill="#fb7185" fillOpacity="0.55" />
        <ellipse cx="80" cy="52.5" rx="5.5" ry="3.1" fill="#fb7185" fillOpacity="0.55" />

        {/* Friendly blinking eyes */}
        <g className="animate-blink-eyes">
          <circle cx="47" cy="44.5" r="4" fill="#062c24" />
          <circle cx="73" cy="44.5" r="4" fill="#062c24" />
          <circle cx="45.6" cy="43" r="1.4" fill="#ffffff" />
          <circle cx="71.6" cy="43" r="1.4" fill="#ffffff" />
        </g>

        {/* Warm smile */}
        <path
          d="M52.5 52.5C55 56.5 65 56.5 67.5 52.5"
          stroke="#062c24"
          strokeWidth="2.8"
          strokeLinecap="round"
        />

        {/* Mini dark ECG visor + glowing heartbeat line */}
        <rect x="33" y="64" width="54" height="22" rx="11" fill="#062c24" fillOpacity="0.92" />
        <path
          d="M38 75H47L51 68L55.5 82L60.5 67L64.5 78L68 75H82"
          stroke="#71f9d8"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="animate-ecg-dash"
        />
      </svg>
    </div>
  );
}

/** Tiny 3-bar active heartbeat equalizer indicator for the live stage card. */
function PulseEqualizer() {
  return (
    <div className="flex items-end gap-0.5 h-4 px-1" aria-hidden="true">
      <span className="w-1 h-3 rounded-full bg-primary animate-wave-bar" style={{ animationDelay: '0ms' }} />
      <span className="w-1 h-4 rounded-full bg-primary animate-wave-bar" style={{ animationDelay: '180ms' }} />
      <span className="w-1 h-2.5 rounded-full bg-primary animate-wave-bar" style={{ animationDelay: '340ms' }} />
    </div>
  );
}

export default function LoadingSpinner({ hasImage = false, claimText = '' }) {
  const steps = useMemo(() => buildPipelineSteps(hasImage), [hasImage]);
  const messageQueue = useMemo(() => {
    const pool = hasImage ? [...IMAGE_WARM_MESSAGES, ...WARM_MESSAGES] : WARM_MESSAGES;
    return shuffleItems(pool);
  }, [hasImage]);

  const [elapsedMs, setElapsedMs] = useState(0);
  const [messageIndex, setMessageIndex] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    setElapsedMs(0);
    setMessageIndex(0);

    const progressTimer = setInterval(() => {
      setElapsedMs(Date.now() - startedAt);
    }, 80);

    const messageTimer = setInterval(() => {
      setMessageIndex((prev) => (prev + 1) % messageQueue.length);
    }, 3200);

    return () => {
      clearInterval(progressTimer);
      clearInterval(messageTimer);
    };
  }, [messageQueue]);

  const { activeIndex, states, overallPercent } = useMemo(
    () => computeStageSnapshot(steps, elapsedMs),
    [steps, elapsedMs]
  );

  const currentMessage = messageQueue[messageIndex] || WARM_MESSAGES[0];
  const activeStep = steps[activeIndex] || steps[steps.length - 1];
  const elapsedSec = Math.floor(elapsedMs / 1000);
  const truncatedClaim =
    claimText && claimText.length > 92 ? `${claimText.slice(0, 89).trimEnd()}...` : claimText;

  return (
    <div
      className="relative w-full max-w-2xl mx-auto p-5 sm:p-7 bg-surface-container-lowest/85 backdrop-blur-md rounded-2xl border border-outline-variant/40 shadow-soft overflow-hidden animate-fade-in-up"
      role="status"
      aria-live="polite"
      aria-label="Analyzing medical claim"
    >
      {/* Ambient background glow */}
      <div className="pointer-events-none absolute -top-24 -left-24 w-64 h-64 rounded-full bg-primary/12 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -right-24 w-64 h-64 rounded-full bg-primary-container/15 blur-3xl" />

      {/* Top Overall Progress Ribbon */}
      <div className="absolute top-0 left-0 right-0 h-1.5 bg-surface-container-high overflow-hidden">
        <div
          className="h-full bg-gradient-to-r from-primary via-primary-container to-primary transition-all duration-150 ease-linear relative overflow-hidden"
          style={{ width: `${overallPercent}%` }}
        >
          <div className="absolute inset-0 w-1/2 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-progress-shine" />
        </div>
      </div>

      <div className="relative z-10 flex flex-col items-center">
        {/* Status & Elapsed Pill */}
        <div className="w-full flex items-center justify-between gap-3 mb-1.5 text-xs font-body text-on-surface-variant">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/10 text-primary font-semibold">
            <span className="w-2 h-2 rounded-full bg-primary animate-pulse" />
            {activeStep.label}
          </span>
          <span className="tabular-nums px-2.5 py-1 rounded-full bg-surface-container text-on-surface-variant/80">
            {overallPercent}% · {elapsedSec}s
          </span>
        </div>

        {/* Friendly Animated Companion */}
        <CareMascot />

        {/* Headline + Randomized Heartwarming Message */}
        <div className="text-center w-full max-w-xl mb-4">
          <h3 className="font-headline text-2xl sm:text-[1.75rem] text-on-surface mb-2 tracking-tight">
            Bringing Up Your Answer
          </h3>

          <div
            key={messageIndex}
            className="min-h-[2.6rem] flex items-center justify-center animate-warm-fade-slide"
          >
            <p className="inline-flex items-center gap-2 font-body text-xs sm:text-sm text-on-surface-variant bg-surface-container-low/90 border border-outline-variant/30 px-4 py-1.5 rounded-full shadow-xs">
              <span aria-hidden="true" className="text-base leading-none shrink-0">{currentMessage.emoji}</span>
              <span>{currentMessage.text}</span>
            </p>
          </div>
        </div>

        {/* Submitted Claim / Screenshot Context Pill */}
        {(truncatedClaim || hasImage) && (
          <div className="w-full mb-4 px-3.5 py-2 rounded-xl bg-surface-container-low/70 border border-outline-variant/25 flex items-center gap-2.5 text-xs sm:text-sm font-body text-on-surface-variant">
            <span className="material-symbols-outlined text-base text-primary shrink-0">
              {hasImage && !truncatedClaim ? 'image' : 'format_quote'}
            </span>
            <span className="truncate">
              {truncatedClaim ? (
                <>
                  Verifying: <span className="text-on-surface font-medium">"{truncatedClaim}"</span>
                </>
              ) : (
                'Verifying claims extracted from your uploaded screenshot'
              )}
            </span>
          </div>
        )}

        {/* Dynamic Live Pipeline Stages */}
        <div className="w-full flex flex-col gap-2.5">
          {steps.map((step, index) => {
            const { status, progress } = states[index];
            const isCompleted = status === 'completed';
            const isActive = status === 'active';

            return (
              <div
                key={step.id}
                className={`relative overflow-hidden rounded-xl border p-3 sm:p-3.5 transition-all duration-300 ease-out flex items-center gap-3.5 ${
                  isActive
                    ? 'bg-surface-container-low border-primary/45 shadow-sm scale-[1.01]'
                    : isCompleted
                      ? 'bg-surface-container-lowest/70 border-primary/25'
                      : 'bg-surface-container-lowest/35 border-outline-variant/20 opacity-60'
                }`}
              >
                {/* Bottom per-card progress bar */}
                <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-surface-container-high/80">
                  <div
                    className={`h-full transition-all duration-150 ease-linear ${
                      isCompleted ? 'bg-primary' : isActive ? 'bg-primary-container' : 'bg-transparent'
                    }`}
                    style={{ width: `${progress}%` }}
                  />
                </div>

                {/* Stage Icon Badge */}
                <div
                  className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center transition-all duration-300 ${
                    isCompleted
                      ? 'bg-primary/15 text-primary'
                      : isActive
                        ? 'bg-primary text-on-primary shadow-sm scale-105'
                        : 'bg-surface-container text-on-surface-variant'
                  }`}
                >
                  <span className="material-symbols-outlined text-lg">
                    {isCompleted ? 'check' : step.icon}
                  </span>
                </div>

                {/* Stage Title + Dynamic Microcopy */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-headline text-sm sm:text-base font-semibold text-on-surface truncate">
                      {step.label}
                    </span>
                    {isCompleted && (
                      <span className="text-[11px] font-body font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-full shrink-0">
                        Done
                      </span>
                    )}
                  </div>
                  <p className="font-body text-xs text-on-surface-variant truncate mt-0.5">
                    {isCompleted ? step.doneText : isActive ? step.activeText : 'Waiting calmly in line...'}
                  </p>
                </div>

                {/* Right Status Indicator */}
                <div className="shrink-0 flex items-center justify-center w-8">
                  {isCompleted ? (
                    <span className="material-symbols-outlined text-primary text-xl animate-warm-fade-slide">
                      check_circle
                    </span>
                  ) : isActive ? (
                    <PulseEqualizer />
                  ) : (
                    <span className="w-2 h-2 rounded-full bg-outline-variant/60" />
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Calm Reassuring Footer */}
        <div className="mt-4 font-body text-xs text-on-surface-variant/85 text-center bg-surface-container/70 border border-outline-variant/20 px-4 py-1.5 rounded-full inline-flex items-center gap-2">
          <span className="material-symbols-outlined text-sm text-primary">shield_lock</span>
          <span>Processed securely · Caring, evidence-backed guidance for education</span>
        </div>
      </div>
    </div>
  );
}
