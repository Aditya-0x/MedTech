import React from 'react';

/**
 * Shared 2026 frosted glass surface used across Claims and TruMeds result views.
 */
export function GlassCard({ children, className = '', as: Component = 'div' }) {
  return (
    <Component
      className={`rounded-3xl bg-white/78 dark:bg-white/[0.04] backdrop-blur-xl border border-black/[0.06] dark:border-white/[0.08] shadow-[0_4px_24px_rgba(20,30,26,0.04)] dark:shadow-[0_8px_32px_rgba(0,0,0,0.28)] transition-colors duration-300 ${className}`}
    >
      {children}
    </Component>
  );
}

/**
 * Shared compact pill button matching the landing workspace utility controls.
 */
export function PillActionButton({ children, onClick, disabled = false, className = '', title, type = 'button', id }) {
  return (
    <button
      id={id}
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full font-ui text-xs sm:text-[13px] font-medium tracking-[-0.01em] bg-white/80 dark:bg-white/[0.06] hover:bg-white dark:hover:bg-white/[0.1] backdrop-blur-xl border border-black/[0.08] dark:border-white/[0.1] text-on-surface dark:text-white transition-all duration-200 shadow-xs disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer ${className}`}
    >
      {children}
    </button>
  );
}

export function ArrowLeftIcon({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M19 12H5M5 12L10.5 6.5M5 12L10.5 17.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ArrowRightIcon({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M5 12H19M19 12L13.5 6.5M19 12L13.5 17.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ExternalArrowIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M7 17L17 7M17 7H9M17 7V15" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function BookmarkIcon({ filled = false, className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M7 4.5H17C17.828 4.5 18.5 5.172 18.5 6V20L12 16.2L5.5 20V6C5.5 5.172 6.172 4.5 7 4.5Z"
        fill={filled ? 'currentColor' : 'none'}
        fillOpacity={filled ? '0.2' : '0'}
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CheckCircleIcon({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.65" />
      <path d="M8.5 12.2L10.8 14.5L15.6 9.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ShieldAlertIcon({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12 3.5L19 6.5V12C19 16.3 15.9 19.7 12 20.8C8.1 19.7 5 16.3 5 12V6.5L12 3.5Z"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
      <path d="M12 8.8V12.8" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="12" cy="15.8" r="0.9" fill="currentColor" />
    </svg>
  );
}

export function PinIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12 20.5C15.5 16.8 18 13.8 18 10.2C18 6.8 15.3 4 12 4C8.7 4 6 6.8 6 10.2C6 13.8 8.5 16.8 12 20.5Z"
        fill="currentColor"
        fillOpacity="0.12"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="10.2" r="2.1" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

export function PhoneIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M6.5 4.5H9.8L11.2 8.2L9.2 9.8C10.2 11.9 12.1 13.8 14.2 14.8L15.8 12.8L19.5 14.2V17.5C19.5 18.6 18.6 19.5 17.5 19.5C10.9 19.5 4.5 13.1 4.5 6.5C4.5 5.4 5.4 4.5 6.5 4.5Z"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
    </svg>
  );
}
