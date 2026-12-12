import React, { useState } from 'react';
import LegalModal from './LegalModal';

export default function Footer({ minimal = false }) {
  const [legalDoc, setLegalDoc] = useState(null);

  if (minimal) {
    return (
      <>
        <footer className="w-full pb-4 pt-1 px-6 flex flex-col items-center gap-2 text-center relative z-20">
          <nav className="flex flex-wrap justify-center items-center gap-x-5 gap-y-1 text-[11px] sm:text-xs font-body text-on-surface-variant/65">
            <button
              type="button"
              className="hover:text-primary transition-colors cursor-pointer bg-transparent border-0 p-0"
              onClick={() => setLegalDoc('privacy')}
            >
              Privacy Policy
            </button>
            <button
              type="button"
              className="hover:text-primary transition-colors cursor-pointer bg-transparent border-0 p-0"
              onClick={() => setLegalDoc('terms')}
            >
              Terms of Service
            </button>
          </nav>
        </footer>
        <LegalModal doc={legalDoc} onClose={() => setLegalDoc(null)} />
      </>
    );
  }

  return (
    <>
      <footer className="w-full py-5 px-6 md:px-10 bg-background/70 backdrop-blur-sm border-t border-outline-variant/25">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row justify-between items-center gap-4">
          <div className="flex items-center gap-2.5 text-center sm:text-left">
            <span className="font-headline text-sm font-bold text-primary tracking-tight">MedVerify</span>
            <span className="text-outline-variant" aria-hidden="true">·</span>
            <span className="font-body text-xs text-on-surface-variant/80">
              Evidence-based clinical verification for educational use
            </span>
          </div>

          <nav className="flex flex-wrap justify-center sm:justify-end gap-x-6 gap-y-2">
            <button
              type="button"
              className="font-body text-xs sm:text-sm text-on-surface-variant hover:text-primary transition-colors cursor-pointer bg-transparent border-0 p-0"
              onClick={() => setLegalDoc('privacy')}
            >
              Privacy Policy
            </button>
            <button
              type="button"
              className="font-body text-xs sm:text-sm text-on-surface-variant hover:text-primary transition-colors cursor-pointer bg-transparent border-0 p-0"
              onClick={() => setLegalDoc('terms')}
            >
              Terms of Service
            </button>
          </nav>
        </div>
      </footer>
      <LegalModal doc={legalDoc} onClose={() => setLegalDoc(null)} />
    </>
  );
}
