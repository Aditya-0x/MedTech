import React from 'react';

/**
 * Abstract 2026 vector mark: architectural squircle prism with an open top-right orbital cut
 * and a continuous fluid verification tick. Acts as the expand trigger when collapsed.
 */
export function BrandVerifyIcon({ className = 'w-5 h-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="3.5"
        y="3.5"
        width="17"
        height="17"
        rx="5.5"
        fill="currentColor"
        fillOpacity="0.14"
      />
      <path
        d="M14.5 3.5H9C5.962 3.5 3.5 5.962 3.5 9V15C3.5 18.038 5.962 20.5 9 20.5H15C18.038 20.5 20.5 18.038 20.5 15V10.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M8.5 12.2L11.1 14.8L17.4 8.2"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="19" cy="5" r="1.4" fill="currentColor" />
    </svg>
  );
}

/**
 * Abstract architectural collapse glyph: minimal split-frame with subtle inward chevron.
 */
export function CollapsePanelIcon({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="3.5"
        y="4.5"
        width="17"
        height="15"
        rx="4"
        stroke="currentColor"
        strokeWidth="1.65"
      />
      <path d="M9.5 4.5V19.5" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
      <path
        d="M16 9.5L13.2 12L16 14.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Verify Claims: abstract orbital truth-prism with a focal diagnostic sparkle at its core.
 */
export function ClaimsIcon({ active = false, className = 'w-[19px] h-[19px]' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12 3L14.3 9.7L21 12L14.3 14.3L12 21L9.7 14.3L3 12L9.7 9.7L12 3Z"
        fill="currentColor"
        fillOpacity={active ? '0.2' : '0.09'}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="1.75" fill="currentColor" />
      <path
        d="M18.5 4.2V6.8M17.2 5.5H19.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * TruMeds Generics: abstract twin interlocking molecular rings / harmonic bio-capsules.
 */
export function TruMedsIcon({ active = false, className = 'w-[19px] h-[19px]' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="6.2"
        y="3.6"
        width="7.2"
        height="13.2"
        rx="3.6"
        transform="rotate(32 6.2 3.6)"
        fill="currentColor"
        fillOpacity={active ? '0.2' : '0.08'}
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <rect
        x="14.5"
        y="7.8"
        width="6.4"
        height="12"
        rx="3.2"
        transform="rotate(32 14.5 7.8)"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeDasharray="12 4"
      />
      <circle cx="17.8" cy="6.2" r="1.35" fill="currentColor" />
    </svg>
  );
}

/**
 * Verified Archive: abstract perspective stacked planes representing persisted dossiers.
 */
export function ArchiveIcon({ active = false, className = 'w-[19px] h-[19px]' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="4"
        y="4.5"
        width="16"
        height="6"
        rx="2.2"
        fill="currentColor"
        fillOpacity={active ? '0.2' : '0.09'}
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        d="M5.5 14H18.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeOpacity="0.85"
      />
      <path
        d="M7.5 18H16.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeOpacity="0.55"
      />
    </svg>
  );
}

/**
 * About MedVerify: abstract precision aperture / architectural prism node.
 */
export function AboutIcon({ active = false, className = 'w-[19px] h-[19px]' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12 3.5C16.694 3.5 20.5 7.306 20.5 12C20.5 16.694 16.694 20.5 12 20.5C7.306 20.5 3.5 16.694 3.5 12"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M5 7.2C6.4 5.2 8.7 3.8 11.3 3.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeOpacity="0.45"
      />
      <path
        d="M12 8.2L15.8 12L12 15.8L8.2 12L12 8.2Z"
        fill="currentColor"
        fillOpacity={active ? '0.24' : '0.1'}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Contact Support: abstract spatial conduit / directional resonance waves from an anchor node.
 */
export function ContactIcon({ active = false, className = 'w-[19px] h-[19px]' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle
        cx="7.5"
        cy="16.5"
        r="3"
        fill="currentColor"
        fillOpacity={active ? '0.24' : '0.12'}
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        d="M11 16.5C11 11.8 14.8 8 19.5 8"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeOpacity="0.6"
      />
      <path
        d="M7.5 10C7.5 6.4 10.4 3.5 14 3.5C17.6 3.5 20.5 6.4 20.5 10C20.5 13.6 17.6 16.5 14 16.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Minimalist geometric identity node for Sign In / Account dock.
 */
export function UserNodeIcon({ className = 'w-[18px] h-[18px]' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle
        cx="12"
        cy="8.5"
        r="3.2"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        d="M5.8 19.2C6.9 16.2 9.2 14.8 12 14.8C14.8 14.8 17.1 16.2 18.2 19.2"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Delicate minimal padlock indicator for gated routes.
 */
export function LockMinimalIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="5.5"
        y="10.5"
        width="13"
        height="9.5"
        rx="3"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <path
        d="M8.5 10.5V7.8C8.5 5.8 10.1 4.2 12 4.2C13.9 4.2 15.5 5.8 15.5 7.8V10.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Abstract theme toggle glyphs (Sun aperture / Crescent eclipse) matching stroke family.
 */
export function ThemeIcon({ isDark, className = 'w-[18px] h-[18px]' }) {
  if (isDark) {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle
          cx="12"
          cy="12"
          r="4"
          fill="currentColor"
          fillOpacity="0.16"
          stroke="currentColor"
          strokeWidth="1.65"
        />
        <path
          d="M12 3V5M12 19V21M3 12H5M19 12H21M5.6 5.6L7 7M17 17L18.4 18.4M18.4 5.6L17 7M7 17L5.6 18.4"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M19.8 14.6A8 8 0 0 1 9.4 4.2a8.2 8.2 0 1 0 10.4 10.4Z"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
