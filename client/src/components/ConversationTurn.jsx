import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import LegalModal from './LegalModal';
import { ClaimsIcon } from './SidebarIcons';

const CLAIMS_LOADING_STEPS = [
  'Checking trusted medical sources...',
  'Brewing a cup of clarity for your peace of mind...',
  'Checking PubMed, WHO, and clinical guides gently...',
  'Turning complicated jargon into plain words...',
];

const TRUMEDS_LOADING_STEPS = [
  'Finding generic alternatives...',
  'Matching active ingredients & local pharmacies...',
  'Checking safe everyday guidance for you...',
];

const TRUMEDS_FOLLOWUP_STEPS = [
  'Thinking through your question...',
  'Checking guidance and safety notes...',
  'Putting together a clear answer...',
];

const TRUMEDS_PHARMACY_STEPS = [
  'Finding nearby pharmacies...',
  'Checking local chemists & Jan Aushadhi Kendras...',
];

function CopyGlyph({ copied }) {
  if (copied) {
    return (
      <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5 text-primary dark:text-primary-fixed" aria-hidden="true">
        <path d="M5.5 12.5L10 17L19 7.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5" aria-hidden="true">
      <rect x="8" y="8" width="11" height="12" rx="2.5" stroke="currentColor" strokeWidth="1.65" />
      <path d="M16 8V6.5C16 5.4 15.1 4.5 14 4.5H6.5C5.4 4.5 4.5 5.4 4.5 6.5V15.5C4.5 16.6 5.4 17.5 6.5 17.5H8" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
    </svg>
  );
}

function EditGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5" aria-hidden="true">
      <path
        d="M15.5 5.5L18.5 8.5M6 18L6.8 14.5L16.2 5.1C16.8 4.5 17.8 4.5 18.4 5.1L18.9 5.6C19.5 6.2 19.5 7.2 18.9 7.8L9.5 17.2L6 18Z"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Right-aligned conversational query bubble matching the Gemini reference thread layout.
 */
export function UserPromptBubble({ text, imagePreview, fallbackLabel = 'Uploaded medical image', onEdit }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="w-full flex flex-col items-end gap-1.5 group">
      <div className="max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-2.5 bg-black/[0.04] dark:bg-white/[0.05] text-on-surface dark:text-white/90 font-ui text-sm sm:text-[14.5px] leading-relaxed whitespace-pre-wrap">
        {imagePreview && (
          <img
            src={imagePreview}
            alt="Submitted prescription or claim screenshot"
            loading="lazy"
            decoding="async"
            className="max-h-36 rounded-2xl object-cover mb-2.5 border border-black/[0.08] dark:border-white/[0.1]"
          />
        )}
        <span>{text || fallbackLabel}</span>
      </div>

      {/* Quiet Copy / Edit hover actions under right bubble */}
      {text && (
        <div className="flex items-center gap-1 pr-1 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={handleCopy}
            title={copied ? 'Copied' : 'Copy prompt'}
            aria-label="Copy prompt"
            className="w-7 h-7 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-on-surface-variant dark:text-white/60 hover:text-on-surface dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <CopyGlyph copied={copied} />
          </button>
          {onEdit && (
            <button
              type="button"
              onClick={() => onEdit(text)}
              title="Edit prompt"
              aria-label="Edit prompt"
              className="w-7 h-7 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-on-surface-variant dark:text-white/60 hover:text-on-surface dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <EditGlyph />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Minimal inline left-aligned loading line directly matching Gemini's `✦ Searching the web` UI.
 */
export function InlineThinkingLine({ mode = 'claim', hasImage = false, medicineLabel = '' }) {
  const queue = useMemo(() => {
    if (mode === 'trumeds-pharmacy') {
      return TRUMEDS_PHARMACY_STEPS;
    }
    if (mode === 'trumeds-followup') {
      return medicineLabel
        ? [
            'Thinking through your question...',
            `Checking guidance for ${medicineLabel}...`,
            'Putting together a clear answer...',
          ]
        : TRUMEDS_FOLLOWUP_STEPS;
    }
    if (mode === 'trumeds') {
      return hasImage
        ? ['Reading your medicine photo...', ...TRUMEDS_LOADING_STEPS]
        : TRUMEDS_LOADING_STEPS;
    }
    return hasImage
      ? ['Reading your uploaded screenshot...', ...CLAIMS_LOADING_STEPS]
      : CLAIMS_LOADING_STEPS;
  }, [mode, hasImage, medicineLabel]);

  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    setStepIdx(0);
    const id = setInterval(() => {
      setStepIdx((prev) => (prev + 1) % queue.length);
    }, 3000);
    return () => clearInterval(id);
  }, [queue]);

  return (
    <div
      className="w-full flex items-center gap-3 py-2 animate-fade-in-up"
      role="status"
      aria-live="polite"
      aria-label={queue[stepIdx]}
    >
      <span className="text-primary dark:text-primary-fixed animate-pulse shrink-0">
        <ClaimsIcon active className="w-[18px] h-[18px]" />
      </span>

      <span
        key={stepIdx}
        className="font-ui text-sm sm:text-[15px] font-medium tracking-[-0.01em] text-on-surface/85 dark:text-white/85 animate-warm-fade-slide"
      >
        {queue[stepIdx]}
      </span>
    </div>
  );
}

/**
 * Shared bottom-docked container matching Gemini's persistent Ask bar + quiet disclaimer caption.
 */
export function DockedPromptShell({ sidebarExpanded = false, disclaimer, children }) {
  const [legalDoc, setLegalDoc] = useState(null);

  const content = (
    <>
      <div
        className={`fixed bottom-0 left-0 right-0 z-20 bg-gradient-to-t from-background via-background to-transparent pt-8 pb-3.5 px-4 transition-[left] duration-300 ease-out ${
          sidebarExpanded ? 'md:left-64' : 'md:left-[68px]'
        }`}
      >
        <div className="max-w-3xl mx-auto flex flex-col items-center gap-2">
          {children}
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-[11px] font-ui text-on-surface-variant/60 dark:text-white/45 text-center">
            <span>{disclaimer}</span>
            <button
              type="button"
              onClick={() => setLegalDoc('privacy')}
              className="hover:text-on-surface dark:hover:text-white/80 underline decoration-transparent hover:decoration-current transition-colors cursor-pointer bg-transparent border-0 p-0"
            >
              Privacy
            </button>
            <button
              type="button"
              onClick={() => setLegalDoc('terms')}
              className="hover:text-on-surface dark:hover:text-white/80 underline decoration-transparent hover:decoration-current transition-colors cursor-pointer bg-transparent border-0 p-0"
            >
              Terms
            </button>
          </div>
        </div>
      </div>
      <LegalModal doc={legalDoc} onClose={() => setLegalDoc(null)} />
    </>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
