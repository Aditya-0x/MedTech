import React, { useEffect } from 'react';
import Tooltip from './Tooltip';

export default function LegalModal({ doc, onClose }) {
  useEffect(() => {
    if (!doc) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [doc, onClose]);

  if (!doc) return null;

  const isPrivacy = doc === 'privacy';
  const grievanceEmail = (import.meta.env.VITE_GRIEVANCE_EMAIL || '').trim();

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-background/60 backdrop-blur-sm" onClick={onClose}></div>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-modal-title"
        className="relative w-full max-w-3xl bg-surface-container-lowest border border-outline-variant rounded-3xl shadow-float flex flex-col max-h-[85vh] animate-fade-in-up"
      >
        <div className="flex justify-between items-center p-6 border-b border-outline-variant/40">
          <h2 id="legal-modal-title" className="font-headline text-3xl text-on-surface">
            {isPrivacy ? 'Privacy Policy' : 'Terms of Service'}
          </h2>
          <Tooltip content="Close (Esc)" position="left">
            <button
              type="button"
              onClick={onClose}
              title="Close"
              className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-surface-variant text-on-surface-variant transition-colors"
              aria-label="Close legal modal"
            >
              <span className="material-symbols-outlined">close</span>
            </button>
          </Tooltip>
        </div>
        <div className="p-8 overflow-y-auto font-body text-on-surface-variant space-y-6">
          {isPrivacy ? (
            <>
              <p className="text-sm leading-relaxed text-on-surface-variant/90">
                This notice explains how MedVerify processes personal data for users in India under the{' '}
                <strong>Digital Personal Data Protection (DPDP) Act, 2023</strong> and the{' '}
                <strong>DPDP Rules, 2025</strong>.
              </p>
              <section>
                <h3 className="text-xl font-bold text-on-surface mb-2">1. Data Fiduciary &amp; Scope</h3>
                <p className="leading-relaxed">
                  MedVerify operates as an educational health information platform and acts as the Data Fiduciary for personal data you submit through this service. MedVerify is <strong>not</strong> a licensed medical provider, hospital, telemedicine clinic, or HIPAA Covered Entity.
                </p>
              </section>
              <section>
                <h3 className="text-xl font-bold text-on-surface mb-2">2. Personal Data Collected &amp; Purpose</h3>
                <p className="leading-relaxed">
                  Depending on the features you use, we process: (a) account profile details (display name, email address, and avatar selection or compressed avatar image) to authenticate and personalize your workspace; (b) saved verification reports you choose to store in your Archive; (c) active session metadata (IP address and User-Agent) to secure your account and let you review/revoke logged-in devices; (d) hash-chained security audit logs for abuse prevention and integrity; (e) optional browser GPS coordinates only when you explicitly click <strong>Set location</strong> in TruMeds to locate nearby pharmacies; and (f) submitted health claims, medicine names, and uploaded images to generate educational fact-checks and generic lookup results. Text claims undergo best-effort identifier redaction before outbound AI synthesis. Before uploading an image, you can use the optional in-browser <strong>Redact / Crop</strong> tool (solid blackout, coarse pixelate, or crop), which permanently modifies pixels client-side and strips camera EXIF/GPS metadata prior to upload. For security, saved report contents (<code className="text-xs px-1.5 py-0.5 rounded bg-surface-container-high text-on-surface">claim</code>, <code className="text-xs px-1.5 py-0.5 rounded bg-surface-container-high text-on-surface">synthesis</code>, <code className="text-xs px-1.5 py-0.5 rounded bg-surface-container-high text-on-surface">verdict</code>, <code className="text-xs px-1.5 py-0.5 rounded bg-surface-container-high text-on-surface">sources</code>) support optional <strong>app-layer AES-256-GCM encryption</strong> at rest when <code className="text-xs px-1.5 py-0.5 rounded bg-surface-container-high text-on-surface">DATA_ENCRYPTION_KEY</code> is configured on the server (in addition to database storage encryption in production AWS RDS).
                </p>
              </section>
              <section>
                <h3 className="text-xl font-bold text-on-surface mb-2">3. Third-Party Processors &amp; Cross-Border Notice</h3>
                <ul className="list-disc pl-5 space-y-2 leading-relaxed">
                  <li>
                    <strong>Public clinical lookups:</strong> WHO Global Health Observatory (GHO), ODPHP MyHealthfinder, PubMed, ClinicalTrials.gov, and OpenFDA receive sanitized query terms to retrieve scientific evidence.
                  </li>
                  <li>
                    <strong>AI &amp; OCR processors:</strong> Google Gemini and Mistral AI process queries and optical character recognition. <strong>Uploaded images are sent directly to Mistral OCR / Gemini Vision before text redaction is applied</strong>; you must provide explicit consent before submitting any image, and temporary Mistral files are deleted after processing.
                  </li>
                  <li>
                    <strong>Location lookup:</strong> When you request location in TruMeds, browser coordinates are sent server-side to Ola Maps or OpenStreetMap to resolve your area label and nearby pharmacies.
                  </li>
                  <li>
                    <strong>Authentication &amp; email:</strong> Google Identity Services (if you choose Google Sign-In) and our configured SMTP provider (to deliver one-time passcodes and respond to inquiries).
                  </li>
                  <li>
                    <strong>Cloud hosting &amp; cross-border transfer:</strong> MedVerify infrastructure is hosted on AWS. Data may be processed outside India (for example, in <code className="text-xs px-1.5 py-0.5 rounded bg-surface-container-high text-on-surface">us-east-1</code>) unless the deployment is configured in an India region such as <code className="text-xs px-1.5 py-0.5 rounded bg-surface-container-high text-on-surface">ap-south-1</code>.
                  </li>
                </ul>
              </section>
              <section>
                <h3 className="text-xl font-bold text-on-surface mb-2">4. Retention Schedule</h3>
                <p className="leading-relaxed">
                  Email OTP codes expire in 60 seconds and are swept hourly. Expired or revoked session records are swept after 24 hours. Saved reports are retained in your Archive until you delete individual reports or permanently delete your account. Anonymized, hash-chained security audit logs are retained for tamper-evidence and system integrity, with no email or display name PII retained after account deletion.
                </p>
              </section>
              <section>
                <h3 className="text-xl font-bold text-on-surface mb-2">5. Your Rights (DPDP Data Principal)</h3>
                <ul className="list-disc pl-5 space-y-1.5 leading-relaxed">
                  <li>
                    <strong>Access &amp; export:</strong> Download a JSON copy of your account data anytime inside <strong>Edit Profile</strong>.
                  </li>
                  <li>
                    <strong>Erasure:</strong> Permanently delete your account (profile, saved reports, and active sessions) inside <strong>Edit Profile</strong>.
                  </li>
                  <li>
                    <strong>Session control:</strong> Review and revoke active devices inside <strong>Archive</strong>.
                  </li>
                  <li>
                    <strong>Withdraw location consent:</strong> Revoke optional GPS access anytime via your browser&apos;s site permissions.
                  </li>
                  <li>
                    <strong>Correction &amp; grievance redressal:</strong> Reach out through the in-app Contact form for data corrections or complaints.
                  </li>
                </ul>
              </section>
              <section>
                <h3 className="text-xl font-bold text-on-surface mb-2">6. Grievance Officer</h3>
                <p className="leading-relaxed">
                  {grievanceEmail ? (
                    <>
                      You may contact our Grievance Officer at{' '}
                      <a
                        href={`mailto:${grievanceEmail}`}
                        className="font-semibold text-primary hover:underline"
                      >
                        {grievanceEmail}
                      </a>
                      , or always reach us via the in-app <strong>Contact</strong> form using the subject{' '}
                      <strong>&ldquo;Privacy / Grievance&rdquo;</strong>.
                    </>
                  ) : (
                    <>
                      To raise a privacy request or complaint, please submit the in-app <strong>Contact</strong> form with the subject{' '}
                      <strong>&ldquo;Privacy / Grievance&rdquo;</strong>.
                    </>
                  )}{' '}
                  Acknowledgment and grievance redressal follow the timelines prescribed under the DPDP Act, 2023 and DPDP Rules, 2025.
                </p>
              </section>
              <section>
                <h3 className="text-xl font-bold text-on-surface mb-2">7. No Third-Party Advertising</h3>
                <p className="leading-relaxed">
                  MedVerify does not load third-party advertising networks and does not sell your personal data or health queries.
                </p>
              </section>
            </>
          ) : (
            <>
              <section>
                <h3 className="text-xl font-bold text-on-surface mb-2">1. Not Medical Advice (Educational Only)</h3>
                <p className="leading-relaxed">
                  MedVerify synthesizes publicly available clinical information for educational and informational purposes only. It is <strong>not</strong> a telemedicine consultation, diagnosis, prescription service, or substitute for a Registered Medical Practitioner (RMP) or licensed pharmacist under Indian law. Always seek professional care and never delay emergency medical treatment based on output from this platform.
                </p>
              </section>
              <section>
                <h3 className="text-xl font-bold text-on-surface mb-2">2. Indicative Pricing &amp; Pharmacy Data</h3>
                <p className="leading-relaxed">
                  TruMeds INR price comparisons and savings percentages are AI-estimated indicative benchmarks — <strong>not official NPPA or Jan Aushadhi MRPs</strong>. Nearby pharmacy listings are sourced from mapping providers and open-now status may be unavailable or outdated. Always confirm final medicine suitability, dosage, availability, and MRP with a licensed pharmacist.
                </p>
              </section>
              <section>
                <h3 className="text-xl font-bold text-on-surface mb-2">3. Acceptable Use &amp; Consent</h3>
                <p className="leading-relaxed">
                  Do not upload third-party personal data or another person&apos;s medical/patient records without lawful consent. You agree not to conduct automated abuse, bypass rate limits, scrape the platform, or attempt unauthorized access to other users&apos; accounts, reports, or sessions.
                </p>
              </section>
              <section>
                <h3 className="text-xl font-bold text-on-surface mb-2">4. Limitation of Liability</h3>
                <p className="leading-relaxed">
                  MedVerify is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo; without warranties of clinical completeness, accuracy, merchantability, or uninterrupted availability. AI-assisted synthesis and third-party datasets may contain errors or omissions. To the fullest extent permitted by applicable law, MedVerify and its operators are not liable for healthcare, purchasing, or reliance decisions made using this platform.
                </p>
              </section>
            </>
          )}
        </div>
        <div className="p-6 border-t border-outline-variant/40 bg-surface-container flex justify-end rounded-b-3xl">
          <button
            type="button"
            onClick={onClose}
            className="bg-primary text-on-primary px-8 py-2.5 rounded-xl font-bold hover:bg-on-primary-fixed-variant transition-colors"
          >
            I Understand
          </button>
        </div>
      </div>
    </div>
  );
}
