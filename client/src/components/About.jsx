import React, { useState } from 'react';
import {
  CheckCircleIcon,
  ExternalArrowIcon,
  GlassCard,
  PinIcon,
} from './GlassPrimitives';
import { ClaimsIcon, TruMedsIcon } from './SidebarIcons';

const PILLARS = [
  {
    id: '01',
    title: 'Evidence-Backed Fact Checks',
    description:
      'Cross-checks WHO data, PubMed studies, ClinicalTrials.gov, and OpenFDA recalls, then summarizes what matters in plain English.',
    Icon: ClaimsIcon,
  },
  {
    id: '02',
    title: 'Affordable Generics',
    description:
      'Matches brand-name medicines or prescription photos to active generic formulations, indicative INR estimates, and nearby pharmacies sorted by distance.',
    Icon: TruMedsIcon,
  },
  {
    id: '03',
    title: 'Privacy-Conscious Design',
    description:
      'Applies best-effort text PHI redaction before external clinical lookups, asks explicit consent before image OCR or location lookup, and loads zero third-party ads.',
    Icon: CheckCircleIcon,
  },
];

export default function About({ theme = 'dark' }) {
  const [avatarFailed, setAvatarFailed] = useState(false);

  const gradientStyle = {
    backgroundImage:
      theme === 'dark'
        ? 'linear-gradient(95deg, #71f9d8 0%, #50dcbc 55%, #fda4af 100%)'
        : 'linear-gradient(95deg, #005142 0%, #006b58 58%, #b45364 100%)',
  };

  return (
    <div className="w-full max-w-4xl mx-auto flex-1 px-4 sm:px-6 py-4 sm:py-6 flex flex-col justify-center gap-6 sm:gap-7 animate-fade-in-up">
      {/* Centered Editorial Hero */}
      <header className="flex flex-col items-center text-center">
        <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.07] dark:border-white/[0.09] font-ui text-xs font-medium text-on-surface-variant dark:text-white/75 mb-3.5">
          <span className="w-1.5 h-1.5 rounded-full bg-primary dark:bg-primary-fixed" aria-hidden="true" />
          <span>About MedVerify</span>
        </div>

        <h1 className="font-headline text-3xl sm:text-4xl font-normal tracking-tight text-on-surface dark:text-white leading-[1.15] mb-2.5 max-w-2xl">
          Plain medical answers,{' '}
          <span className="bg-clip-text text-transparent" style={gradientStyle}>
            backed by science.
          </span>
        </h1>

        <p className="font-body text-sm sm:text-[15px] text-on-surface-variant dark:text-white/70 max-w-xl leading-relaxed">
          MedVerify helps anyone check health claims and discover affordable generic medicines without heavy medical jargon or third-party ad tracking.
        </p>
      </header>

      {/* Open Horizontal 3-Column Capabilities Strip */}
      <section aria-label="Core capabilities" className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-5 border-t border-black/[0.06] dark:border-white/[0.08]">
        {PILLARS.map(({ id, title, description, Icon }) => (
          <div key={id} className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 text-primary dark:text-primary-fixed font-ui text-xs font-semibold">
              <Icon active className="w-4 h-4 shrink-0" />
              <span className="tabular-nums">{id}</span>
            </div>
            <h2 className="font-ui text-sm sm:text-[15px] font-semibold tracking-[-0.015em] text-on-surface dark:text-white">
              {title}
            </h2>
            <p className="font-body text-xs sm:text-[13px] text-on-surface-variant dark:text-white/65 leading-relaxed">
              {description}
            </p>
          </div>
        ))}
      </section>

      {/* Compact Creator Profile Strip */}
      <GlassCard as="section" className="p-5 sm:p-6 flex flex-col sm:flex-row items-center sm:items-start gap-5">
        <div className="relative shrink-0">
          {!avatarFailed ? (
            <picture>
              <source srcSet="/aditya.webp" type="image/webp" />
              <img
                src="/aditya.jpg"
                alt="Aditya Verma"
                width="96"
                height="96"
                loading="lazy"
                decoding="async"
                className="w-20 h-20 sm:w-24 sm:h-24 rounded-full object-cover border border-black/[0.08] dark:border-white/[0.12] shadow-soft"
                onError={() => setAvatarFailed(true)}
              />
            </picture>
          ) : (
            <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-primary/15 dark:bg-primary-fixed/15 border border-primary/25 text-primary dark:text-primary-fixed flex items-center justify-center font-headline text-xl">
              AV
            </div>
          )}
        </div>

        <div className="flex-1 text-center sm:text-left min-w-0">
          <div className="font-ui text-[10.5px] font-semibold uppercase tracking-[0.06em] text-on-surface-variant/60 dark:text-white/45 mb-0.5">
            Built By
          </div>
          <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3 mb-2">
            <h2 className="font-headline text-xl sm:text-2xl text-on-surface dark:text-white">
              Aditya Verma
            </h2>
            <span className="font-ui text-xs font-medium text-primary dark:text-primary-fixed">
              AI &amp; ML Engineer
            </span>
          </div>

          <p className="font-body text-xs sm:text-sm text-on-surface-variant dark:text-white/70 leading-relaxed mb-3.5">
            Created MedVerify to make evidence-backed health fact-checking and transparent generic medicine comparisons fast, calm, and accessible to everyday people.
          </p>

          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
            <a
              href="https://github.com/Aditya-0x"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] border border-black/[0.06] dark:border-white/[0.08] font-ui text-xs font-medium text-on-surface dark:text-white transition-colors"
            >
              <span>GitHub</span>
              <ExternalArrowIcon />
            </a>
            <a
              href="https://www.linkedin.com/in/adivee"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] border border-black/[0.06] dark:border-white/[0.08] font-ui text-xs font-medium text-on-surface dark:text-white transition-colors"
            >
              <span>LinkedIn</span>
              <ExternalArrowIcon />
            </a>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/[0.025] dark:bg-white/[0.04] border border-black/[0.05] dark:border-white/[0.06] font-ui text-xs text-on-surface-variant dark:text-white/65">
              <PinIcon />
              <span>New Delhi, India</span>
            </span>
          </div>
        </div>
      </GlassCard>
    </div>
  );
}
