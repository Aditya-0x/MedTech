import React, { useState, useEffect } from 'react';
import { API_BASE, parseJsonSafe } from '../utils/api';
import {
  CheckCircleIcon,
  ExternalArrowIcon,
  GlassCard,
  PinIcon,
  ShieldAlertIcon,
} from './GlassPrimitives';

const SUPPORT_EMAIL = (import.meta.env.VITE_SUPPORT_EMAIL || '').trim();
const GRIEVANCE_EMAIL = (import.meta.env.VITE_GRIEVANCE_EMAIL || '').trim();

const CHANNELS = [
  ...(SUPPORT_EMAIL
    ? [
        {
          label: 'Support Email',
          value: SUPPORT_EMAIL,
          href: `mailto:${SUPPORT_EMAIL}`,
          external: false,
        },
      ]
    : []),
  ...(GRIEVANCE_EMAIL
    ? [
        {
          label: 'Grievance Officer',
          value: GRIEVANCE_EMAIL,
          href: `mailto:${GRIEVANCE_EMAIL}`,
          external: false,
        },
      ]
    : []),
  {
    label: 'GitHub',
    value: 'github.com/Aditya-0x',
    href: 'https://github.com/Aditya-0x',
    external: true,
  },
  {
    label: 'LinkedIn',
    value: 'linkedin.com/in/adivee',
    href: 'https://www.linkedin.com/in/adivee',
    external: true,
  },
];

const CONTACT_DRAFT_KEY = 'medverify_draft_contact';

function readContactDraft() {
  try {
    const raw = sessionStorage.getItem(CONTACT_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export default function Contact({ user, theme = 'dark' }) {
  const [formData, setFormData] = useState(() => {
    const saved = readContactDraft();
    return {
      name: saved?.name || '',
      email: saved?.email || '',
      subject: saved?.subject || '',
      message: saved?.message || '',
    };
  });
  const [draftRestored, setDraftRestored] = useState(() => {
    const saved = readContactDraft();
    return Boolean(saved?.subject?.trim() || saved?.message?.trim());
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (user) {
      setFormData((prev) => ({
        ...prev,
        name: user.name || prev.name,
        email: user.email || prev.email,
      }));
    }
  }, [user]);

  // Autosave contact draft in sessionStorage (clears on successful submit)
  useEffect(() => {
    try {
      const hasContent =
        formData.subject.trim() ||
        formData.message.trim() ||
        (!user && (formData.name.trim() || formData.email.trim()));
      if (hasContent) {
        sessionStorage.setItem(
          CONTACT_DRAFT_KEY,
          JSON.stringify({
            name: user ? '' : formData.name,
            email: user ? '' : formData.email,
            subject: formData.subject,
            message: formData.message,
          })
        );
      } else {
        sessionStorage.removeItem(CONTACT_DRAFT_KEY);
      }
    } catch {}
  }, [formData, user]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSuccess(false);

    try {
      const res = await fetch(`${API_BASE}/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });

      const data = await parseJsonSafe(res);
      if (!res.ok) throw new Error(data.error || 'Failed to submit message');

      setSuccess(true);
      setDraftRestored(false);
      try {
        sessionStorage.removeItem(CONTACT_DRAFT_KEY);
      } catch {}
      setFormData({
        name: user?.name || '',
        email: user?.email || '',
        subject: '',
        message: '',
      });
    } catch (err) {
      setError(err.message || 'Server error while sending feedback.');
    } finally {
      setLoading(false);
    }
  };

  const gradientStyle = {
    backgroundImage:
      theme === 'dark'
        ? 'linear-gradient(95deg, #71f9d8 0%, #50dcbc 55%, #fda4af 100%)'
        : 'linear-gradient(95deg, #005142 0%, #006b58 58%, #b45364 100%)',
  };

  const inputClasses =
    'w-full rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.08] dark:border-white/[0.1] px-4 py-2.5 font-ui text-sm text-on-surface dark:text-white placeholder-on-surface-variant/50 dark:placeholder-white/40 focus:border-primary/50 focus:outline-none transition-colors disabled:opacity-50 read-only:opacity-70 read-only:cursor-not-allowed';

  return (
    <div className="w-full max-w-4xl mx-auto flex-1 px-4 sm:px-6 py-4 sm:py-6 flex flex-col justify-center gap-6 animate-fade-in-up">
      {/* Centered Header */}
      <header className="flex flex-col items-center text-center">
        <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.07] dark:border-white/[0.09] font-ui text-xs font-medium text-on-surface-variant dark:text-white/75 mb-3">
          <span className="w-1.5 h-1.5 rounded-full bg-primary dark:bg-primary-fixed" aria-hidden="true" />
          <span>Contact</span>
        </div>

        <h1 className="font-headline text-3xl sm:text-4xl font-normal tracking-tight text-on-surface dark:text-white leading-[1.15] mb-2">
          Questions or feedback?{' '}
          <span className="bg-clip-text text-transparent" style={gradientStyle}>
            Let&apos;s talk.
          </span>
        </h1>

        <p className="font-body text-sm sm:text-[15px] text-on-surface-variant dark:text-white/70 max-w-xl leading-relaxed">
          Reach out directly regarding medical sources, TruMeds feedback, or collaboration.
        </p>
      </header>

      {/* Open Channel Directory + Frosted Form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
        {/* Left: Clean Hairline Channel List (zero emoji boxes) */}
        <section className="lg:col-span-5 flex flex-col divide-y divide-black/[0.06] dark:divide-white/[0.08]">
          {CHANNELS.map((ch) => (
            <a
              key={ch.label}
              href={ch.href}
              target={ch.external ? '_blank' : undefined}
              rel={ch.external ? 'noopener noreferrer' : undefined}
              className="group py-3 first:pt-1 flex items-center justify-between gap-3 transition-colors"
            >
              <div className="min-w-0">
                <div className="font-ui text-[11px] font-semibold uppercase tracking-[0.06em] text-on-surface-variant/60 dark:text-white/45 mb-0.5">
                  {ch.label}
                </div>
                <div className="font-ui text-sm font-medium text-on-surface dark:text-white group-hover:text-primary dark:group-hover:text-primary-fixed truncate transition-colors">
                  {ch.value}
                </div>
              </div>
              <span className="text-on-surface-variant/50 dark:text-white/40 group-hover:text-primary dark:group-hover:text-primary-fixed transition-colors shrink-0">
                <ExternalArrowIcon className="w-4 h-4" />
              </span>
            </a>
          ))}

          <div className="py-3 flex items-center justify-between gap-3">
            <div>
              <div className="font-ui text-[11px] font-semibold uppercase tracking-[0.06em] text-on-surface-variant/60 dark:text-white/45 mb-0.5">
                Location
              </div>
              <div className="font-ui text-sm font-medium text-on-surface dark:text-white">
                New Delhi, India
              </div>
            </div>
            <span className="text-on-surface-variant/50 dark:text-white/40 shrink-0">
              <PinIcon className="w-4 h-4" />
            </span>
          </div>

          <div className="py-3">
            <p className="font-ui text-xs text-on-surface-variant/80 dark:text-white/60 leading-relaxed">
              For DPDP privacy requests or grievances, you can always select subject{' '}
              <span className="font-semibold text-on-surface dark:text-white">&ldquo;Privacy / Grievance&rdquo;</span>{' '}
              in the form.
            </p>
          </div>
        </section>

        {/* Right: Clean Frosted Contact Form */}
        <GlassCard as="section" className="lg:col-span-7 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="font-ui text-base font-semibold tracking-[-0.02em] text-on-surface dark:text-white">
              Send a Message
            </h2>
            {draftRestored && (
              <div className="flex items-center gap-1.5 font-ui text-[11px] text-on-surface-variant/75 dark:text-white/55">
                <span>Draft restored</span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => {
                    setDraftRestored(false);
                    try {
                      sessionStorage.removeItem(CONTACT_DRAFT_KEY);
                    } catch {}
                    setFormData({
                      name: user?.name || '',
                      email: user?.email || '',
                      subject: '',
                      message: '',
                    });
                  }}
                  className="text-primary dark:text-primary-fixed hover:underline font-medium cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          {success && (
            <div className="rounded-2xl p-4 mb-5 flex items-start gap-2.5 bg-emerald-500/12 border border-emerald-500/25 text-emerald-800 dark:text-primary-fixed">
              <CheckCircleIcon className="w-4 h-4 mt-0.5 shrink-0" />
              <p className="font-body text-xs sm:text-sm font-medium">
                Message received. We will review your inquiry and reply by email.
              </p>
            </div>
          )}

          {error && (
            <div className="rounded-2xl p-4 mb-5 flex items-start gap-2.5 bg-rose-500/12 border border-rose-500/25 text-rose-800 dark:text-rose-200">
              <ShieldAlertIcon className="w-4 h-4 mt-0.5 shrink-0" />
              <p className="font-body text-xs sm:text-sm font-medium">{error}</p>
            </div>
          )}

          <form onSubmit={handleSubmit} autoComplete="off" className="flex flex-col gap-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="contact-name" className="font-ui text-xs font-medium text-on-surface-variant dark:text-white/70">
                  Name
                </label>
                <input
                  id="contact-name"
                  type="text"
                  placeholder="Your name"
                  className={inputClasses}
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  maxLength={100}
                  required
                  disabled={loading}
                  readOnly={!!user}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="contact-email" className="font-ui text-xs font-medium text-on-surface-variant dark:text-white/70">
                  Email
                </label>
                <input
                  id="contact-email"
                  type="email"
                  placeholder="you@example.com"
                  className={inputClasses}
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  required
                  disabled={loading}
                  readOnly={!!user}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="contact-subject" className="font-ui text-xs font-medium text-on-surface-variant dark:text-white/70">
                Subject
              </label>
              <input
                id="contact-subject"
                type="text"
                placeholder='How can we help? (e.g., "Privacy / Grievance")'
                className={inputClasses}
                value={formData.subject}
                onChange={(e) => setFormData({ ...formData, subject: e.target.value })}
                maxLength={200}
                required
                disabled={loading}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="contact-message" className="font-ui text-xs font-medium text-on-surface-variant dark:text-white/70">
                Message
              </label>
                <textarea
                  id="contact-message"
                  placeholder="Write your question or feedback..."
                  className={`${inputClasses} h-24 resize-none`}
                  value={formData.message}
                  onChange={(e) => setFormData({ ...formData, message: e.target.value })}
                  maxLength={5000}
                  required
                  disabled={loading}
                />
            </div>

            <div className="pt-1 flex justify-end">
              <button
                id="contact-submit-btn"
                type="submit"
                disabled={loading}
                className="px-6 py-2.5 rounded-full bg-primary text-on-primary font-ui text-xs sm:text-sm font-semibold hover:opacity-90 transition-opacity shadow-xs disabled:opacity-60 cursor-pointer"
              >
                {loading ? 'Sending...' : 'Send Message'}
              </button>
            </div>
          </form>
        </GlassCard>
      </div>
    </div>
  );
}
