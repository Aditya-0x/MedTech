import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftIcon, ArrowRightIcon } from './GlassPrimitives';

export const TOUR_STORAGE_KEY = 'medverify_tour_dismissed';

const TOUR_STEPS = [
  {
    id: 'verify',
    title: 'Verify Claims',
    badge: '/',
    path: '/',
    description:
      'Paste a health claim or upload a screenshot — PHI is scrubbed before checking WHO, PubMed, ClinicalTrials, Healthfinder & OpenFDA.',
  },
  {
    id: 'trumeds',
    title: 'TruMeds Finder',
    badge: '/trumeds',
    path: '/trumeds',
    description: 'Find generic equivalents, INR price comparisons, and nearby pharmacies.',
  },
  {
    id: 'command',
    title: 'Quick Jump (Ctrl+K)',
    badge: 'Ctrl+K',
    path: null,
    description:
      'Press Ctrl+K (or ⌘K) anytime to switch views, toggle theme, or search saved reports.',
  },
];

function persistDismissal() {
  try {
    localStorage.setItem(TOUR_STORAGE_KEY, '1');
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}

export default function OnboardingTour({ isOpen, sidebarExpanded = false, onClose, onNavigate }) {
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    if (isOpen) {
      setStepIndex(0);
    }
  }, [isOpen]);

  const dismiss = useCallback(() => {
    persistDismissal();
    onClose?.();
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        dismiss();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, dismiss]);

  if (!isOpen) return null;

  const step = TOUR_STEPS[stepIndex] || TOUR_STEPS[0];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  const handleNext = () => {
    if (isLast) {
      dismiss();
    } else {
      setStepIndex((prev) => Math.min(TOUR_STEPS.length - 1, prev + 1));
    }
  };

  const handleBack = () => {
    setStepIndex((prev) => Math.max(0, prev - 1));
  };

  const handleNavigateStep = () => {
    if (step.path && onNavigate) {
      onNavigate(step.path);
    }
  };

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-labelledby="onboarding-tour-title"
      className={`fixed z-40 left-3 right-3 bottom-3 sm:left-5 sm:right-auto sm:w-[356px] sm:bottom-12 md:bottom-12 rounded-3xl bg-white/92 dark:bg-[#161a19]/92 backdrop-blur-xl border border-black/[0.08] dark:border-white/[0.1] shadow-[0_12px_40px_rgba(20,30,26,0.12)] dark:shadow-[0_16px_48px_rgba(0,0,0,0.5)] p-4 sm:p-5 transition-[left] duration-300 ease-out animate-fade-in-up ${
        sidebarExpanded ? 'md:left-[272px]' : 'md:left-[84px]'
      }`}
    >
      {/* Top row: progress label, optional route badge, close button */}
      <div className="flex items-center justify-between gap-2 mb-2 sm:mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-ui text-[11px] font-semibold tracking-[0.04em] uppercase text-primary dark:text-primary-fixed">
            Quick tour · {stepIndex + 1}/{TOUR_STEPS.length}
          </span>
          {step.path && onNavigate ? (
            <button
              type="button"
              onClick={handleNavigateStep}
              aria-label={`Open ${step.title} (${step.badge})`}
              className="px-2 py-0.5 rounded-full font-ui text-[11px] font-medium bg-primary/10 dark:bg-primary-fixed/12 text-primary dark:text-primary-fixed hover:bg-primary/15 dark:hover:bg-primary-fixed/20 transition-colors cursor-pointer"
            >
              {step.badge}
            </button>
          ) : (
            <kbd className="px-2 py-0.5 rounded-full font-ui text-[11px] font-medium bg-black/[0.05] dark:bg-white/[0.08] text-on-surface-variant dark:text-white/70">
              {step.badge}
            </kbd>
          )}
        </div>

        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss quick tour"
          title="Close (Esc)"
          className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-variant/70 dark:text-white/55 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
        >
          <span className="material-symbols-outlined text-[16px]">close</span>
        </button>
      </div>

      {/* Content */}
      <h2
        id="onboarding-tour-title"
        className="font-ui text-[14.5px] sm:text-[15px] font-semibold tracking-[-0.015em] text-on-surface dark:text-white mb-1"
      >
        {step.title}
      </h2>
      <p className="font-body text-[12.5px] sm:text-[13px] leading-snug sm:leading-relaxed text-on-surface-variant dark:text-white/70 mb-3 sm:mb-4">
        {step.description}
      </p>

      {/* Footer: step dots + controls */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5" role="tablist" aria-label="Tour steps">
          {TOUR_STEPS.map((item, idx) => {
            const active = idx === stepIndex;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={`Go to step ${idx + 1}: ${item.title}`}
                onClick={() => setStepIndex(idx)}
                className={`h-1.5 rounded-full transition-all duration-200 cursor-pointer ${
                  active
                    ? 'w-5 bg-primary dark:bg-primary-fixed'
                    : 'w-1.5 bg-black/[0.14] dark:bg-white/[0.2] hover:bg-black/[0.28] dark:hover:bg-white/[0.35]'
                }`}
              />
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={dismiss}
            className="px-2.5 py-1.5 rounded-full font-ui text-xs font-medium text-on-surface-variant/80 dark:text-white/55 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            Skip
          </button>

          {!isFirst && (
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full font-ui text-xs font-medium text-on-surface-variant dark:text-white/75 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <ArrowLeftIcon className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleNext}
            className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full font-ui text-xs font-semibold bg-primary dark:bg-primary-fixed text-white dark:text-[#0f1715] hover:opacity-90 transition-opacity cursor-pointer shadow-xs"
          >
            <span>{isLast ? 'Done' : 'Next'}</span>
            {!isLast && <ArrowRightIcon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </aside>
  );
}
