import React, { useEffect, useRef, useState } from 'react';
import { API_BASE, parseJsonSafe } from '../utils/api';
import Tooltip from './Tooltip';

export const CARTOON_AVATARS = [
  { id: 'doc-mint', label: 'Doctor', src: '/avatars/avatar-doc-mint.svg' },
  { id: 'nurse-coral', label: 'Medic', src: '/avatars/avatar-nurse-coral.svg' },
  { id: 'scientist-teal', label: 'Researcher', src: '/avatars/avatar-scientist-teal.svg' },
  { id: 'owl-sage', label: 'Wise Owl', src: '/avatars/avatar-owl-sage.svg' },
  { id: 'cat-amber', label: 'Tabby Cat', src: '/avatars/avatar-cat-amber.svg' },
  { id: 'fox-rose', label: 'Fox', src: '/avatars/avatar-fox-rose.svg' },
  { id: 'bot-slate', label: 'Care Bot', src: '/avatars/avatar-bot-slate.svg' },
  { id: 'panda-lavender', label: 'Panda', src: '/avatars/avatar-panda-lavender.svg' },
];

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5MB input before client-side resize
const MAX_DATA_URI_LENGTH = 145_000;
const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];

/**
 * Center-crop and resize an uploaded image to a compact 256x256 WebP (or JPEG) data URI
 * so it stays fast, CSP-safe (no third-party CDN), and well under server limits.
 */
function resizeImageToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Could not initialize image processor.');
        }

        const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
        const sx = Math.max(0, Math.round(((img.naturalWidth || img.width) - side) / 2));
        const sy = Math.max(0, Math.round(((img.naturalHeight || img.height) - side) / 2));
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

        let dataUrl = canvas.toDataURL('image/webp', 0.82);
        if (!dataUrl.startsWith('data:image/webp;base64,')) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        }
        if (dataUrl.length > MAX_DATA_URI_LENGTH) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.65);
        }
        if (dataUrl.length > MAX_DATA_URI_LENGTH) {
          throw new Error('Image is still too large after compression. Please pick a simpler photo.');
        }
        resolve(dataUrl);
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read the selected image file.'));
    };
    img.src = objectUrl;
  });
}

export default function ProfileModal({ isOpen, user, onClose, onProfileUpdated, onAccountDeleted }) {
  const [name, setName] = useState('');
  const [picture, setPicture] = useState(null);
  const [saving, setSaving] = useState(false);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [error, setError] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState(null);
  const [exportError, setExportError] = useState(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const fileInputRef = useRef(null);
  const nameInputRef = useRef(null);

  const isBusy = saving || deleting;

  useEffect(() => {
    if (!isOpen || !user) return;
    setName(user.name || '');
    setPicture(user.picture || null);
    setError(null);
    setSaving(false);
    setProcessingPhoto(false);
    setExporting(false);
    setExportMessage(null);
    setExportError(null);
    setShowDeleteConfirm(false);
    setDeleteConfirmText('');
    setDeleting(false);
    setDeleteError(null);
    const frame = requestAnimationFrame(() => nameInputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [isOpen, user]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e) => {
      if (e.key === 'Escape' && !isBusy) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isBusy, onClose]);

  if (!isOpen || !user) return null;

  const handlePhotoChange = async (e) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;

    setError(null);
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setError('Please choose a PNG, JPG, or WEBP image.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError('Image exceeds 5 MB limit. Please choose a smaller photo.');
      return;
    }

    setProcessingPhoto(true);
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      setPicture(dataUrl);
    } catch (err) {
      setError(err.message || 'Could not process image.');
    } finally {
      setProcessingPhoto(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Display name cannot be empty.');
      return;
    }
    if (trimmedName.length > 100) {
      setError('Display name must be 100 characters or fewer.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/auth/profile`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          picture: picture || null,
        }),
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) throw new Error(data.error || 'Could not save profile changes.');
      onProfileUpdated?.(data.user);
      onClose();
    } catch (err) {
      setError(err.message || 'Server error while saving profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportData = async () => {
    if (exporting || deleting) return;
    setExporting(true);
    setExportError(null);
    setExportMessage(null);
    try {
      const res = await fetch(`${API_BASE}/auth/export`, {
        method: 'GET',
        credentials: 'include',
      });
      if (!res.ok) {
        const data = await parseJsonSafe(res);
        throw new Error(data.error || 'Could not export your data.');
      }
      const rawText = await res.text();
      let payload = rawText;
      try {
        payload = JSON.stringify(JSON.parse(rawText), null, 2);
      } catch {
        // Keep raw JSON text if server already formatted or streamed
      }
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'medverify-data-export.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setExportMessage('Your data export (medverify-data-export.json) has been downloaded.');
    } catch (err) {
      setExportError(err.message || 'Server error while exporting data.');
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleting || deleteConfirmText !== 'DELETE') return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`${API_BASE}/auth/account`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) {
        throw new Error(data.error || 'Could not delete your account.');
      }
      onAccountDeleted?.();
      onClose();
    } catch (err) {
      setDeleteError(err.message || 'Server error while deleting account.');
    } finally {
      setDeleting(false);
    }
  };

  const initial = (name.trim()?.[0] || user.name?.[0] || 'U').toUpperCase();

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-fade-in-up"
      onClick={() => !isBusy && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-modal-title"
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto custom-scrollbar rounded-3xl bg-white/95 dark:bg-[#161a19]/95 backdrop-blur-2xl border border-black/[0.08] dark:border-white/[0.11] shadow-[0_24px_80px_rgba(0,0,0,0.3)] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 pt-6 pb-4 border-b border-black/[0.06] dark:border-white/[0.08]">
          <div>
            <h2 id="profile-modal-title" className="font-headline text-2xl font-normal text-on-surface dark:text-white leading-tight">
              Edit Profile
            </h2>
            <p className="font-ui text-xs text-on-surface-variant dark:text-white/55 mt-0.5">
              Customize your display name and photo or pick a cartoon avatar
            </p>
          </div>
          <Tooltip content="Close (Esc)" position="bottom-end">
            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              aria-label="Close profile dialog"
              className="w-9 h-9 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-on-surface-variant dark:text-white/65 hover:text-on-surface dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>
          </Tooltip>
        </div>

        <form onSubmit={handleSave} className="p-6 flex flex-col gap-6">
          {error && (
            <div role="alert" className="rounded-2xl px-4 py-3 text-xs sm:text-sm font-ui bg-error-container text-on-error-container border border-error/20 flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] shrink-0">error</span>
              <span>{error}</span>
            </div>
          )}

          {/* Avatar preview + Upload / Reset controls */}
          <div className="flex flex-col sm:flex-row items-center gap-5">
            <div className="relative shrink-0">
              {picture ? (
                <img
                  src={picture}
                  alt={name || user.name || 'Profile preview'}
                  width="88"
                  height="88"
                  className="w-[88px] h-[88px] rounded-full object-cover border-2 border-primary/35 dark:border-primary-fixed/40 bg-black/[0.03] dark:bg-white/[0.04] shadow-xs"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-[88px] h-[88px] rounded-full bg-primary/15 dark:bg-primary-fixed/15 text-primary dark:text-primary-fixed flex items-center justify-center font-headline text-3xl border-2 border-primary/25 dark:border-primary-fixed/30">
                  {initial}
                </div>
              )}
              {processingPhoto && (
                <div className="absolute inset-0 rounded-full bg-black/45 flex items-center justify-center">
                  <span className="material-symbols-outlined text-white animate-spin">progress_activity</span>
                </div>
              )}
            </div>

            <div className="flex flex-col items-center sm:items-start gap-2 text-center sm:text-left">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={handlePhotoChange}
                  disabled={saving || processingPhoto}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={saving || processingPhoto}
                  className="px-4 py-2 rounded-full bg-primary text-on-primary font-ui text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
                >
                  {processingPhoto ? 'Processing...' : 'Upload photo'}
                </button>
                {picture && (
                  <button
                    type="button"
                    onClick={() => setPicture(null)}
                    disabled={saving || processingPhoto}
                    className="px-3.5 py-2 rounded-full bg-black/[0.045] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] font-ui text-xs font-medium text-on-surface-variant dark:text-white/75 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Remove
                  </button>
                )}
              </div>
              <p className="font-ui text-[11px] text-on-surface-variant/65 dark:text-white/45">
                PNG, JPG, or WEBP (auto-cropped to 256×256)
              </p>
            </div>
          </div>

          {/* Cartoon avatar picker */}
          <div className="flex flex-col gap-2.5">
            <span className="font-ui text-xs font-semibold text-on-surface-variant dark:text-white/70">
              Or choose a cartoon avatar
            </span>
            <div className="grid grid-cols-4 gap-3" role="group" aria-label="Cartoon avatar options">
              {CARTOON_AVATARS.map((av) => {
                const selected = picture === av.src;
                return (
                  <Tooltip key={av.id} content={av.label} position="top" className="w-full justify-center">
                    <button
                      type="button"
                      onClick={() => {
                        setPicture(av.src);
                        setError(null);
                      }}
                      aria-label={`Choose ${av.label} avatar`}
                      aria-pressed={selected}
                      className={`group relative w-full aspect-square rounded-2xl p-1.5 transition-all cursor-pointer flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
                        selected
                          ? 'bg-primary/12 dark:bg-primary-fixed/15 ring-2 ring-primary dark:ring-primary-fixed'
                          : 'bg-black/[0.025] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] hover:border-primary/40 hover:scale-[1.03]'
                      }`}
                    >
                      <img
                        src={av.src}
                        alt={av.label}
                        width="64"
                        height="64"
                        className="w-full h-full rounded-full object-cover"
                      />
                      {selected && (
                        <span
                          aria-hidden="true"
                          className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-primary dark:bg-primary-fixed text-white dark:text-[#0f1f1b] flex items-center justify-center shadow-xs"
                        >
                          <svg viewBox="0 0 24 24" fill="none" className="w-3 h-3">
                            <path d="M5.5 12.5L10 17L19 7.5" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </span>
                      )}
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          </div>

          {/* Name & read-only email */}
          <div className="flex flex-col gap-3.5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="profile-name-input" className="font-ui text-xs font-semibold text-on-surface-variant dark:text-white/75">
                Display Name
              </label>
              <input
                ref={nameInputRef}
                id="profile-name-input"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
                placeholder="Your name"
                disabled={saving}
                required
                className="w-full rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.09] dark:border-white/[0.11] px-4 py-2.5 font-ui text-sm text-on-surface dark:text-white placeholder:text-on-surface-variant/50 focus:border-primary/60 focus:outline-none transition-colors disabled:opacity-50"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="profile-email-readonly" className="font-ui text-xs font-semibold text-on-surface-variant/70 dark:text-white/50">
                Email (verified)
              </label>
              <input
                id="profile-email-readonly"
                type="email"
                value={user.email || ''}
                readOnly
                disabled
                className="w-full rounded-2xl bg-black/[0.02] dark:bg-white/[0.02] border border-black/[0.05] dark:border-white/[0.06] px-4 py-2.5 font-ui text-sm text-on-surface-variant/75 dark:text-white/45 cursor-not-allowed"
              />
            </div>
          </div>

          {/* Actions */}
          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              className="px-5 py-2.5 rounded-full font-ui text-xs font-medium text-on-surface-variant dark:text-white/70 hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              id="save-profile-btn"
              type="submit"
              disabled={isBusy || processingPhoto}
              className="px-6 py-2.5 rounded-full bg-primary text-on-primary font-ui text-xs font-semibold hover:opacity-90 transition-opacity shadow-xs cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>

        {/* Account & Privacy (outside profile form so Enter cannot trigger deletion) */}
        <section
          aria-labelledby="account-privacy-heading"
          className="px-6 pb-6 pt-5 border-t border-black/[0.06] dark:border-white/[0.08] flex flex-col gap-3.5"
        >
          <div>
            <h3 id="account-privacy-heading" className="font-ui text-xs font-semibold uppercase tracking-[0.06em] text-on-surface-variant dark:text-white/65">
              Account &amp; Privacy (Your Data)
            </h3>
            <p className="font-ui text-[11px] text-on-surface-variant/75 dark:text-white/50 mt-0.5 leading-relaxed">
              Exercise your DPDP data rights: download a JSON copy of your account data or permanently delete your account.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              id="export-data-btn"
              type="button"
              onClick={handleExportData}
              disabled={exporting || deleting}
              className="px-4 py-2 rounded-full bg-black/[0.045] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] border border-black/[0.06] dark:border-white/[0.08] font-ui text-xs font-medium text-on-surface dark:text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              {exporting ? 'Preparing JSON...' : 'Download my data (JSON)'}
            </button>

            <button
              id="toggle-delete-account-btn"
              type="button"
              onClick={() => {
                setShowDeleteConfirm((prev) => !prev);
                setDeleteConfirmText('');
                setDeleteError(null);
              }}
              disabled={deleting || saving}
              aria-expanded={showDeleteConfirm}
              className="px-4 py-2 rounded-full bg-rose-500/10 hover:bg-rose-500/18 border border-rose-500/25 font-ui text-xs font-semibold text-rose-700 dark:text-rose-300 transition-colors cursor-pointer disabled:opacity-50"
            >
              Delete account
            </button>
          </div>

          {exportMessage && (
            <p role="status" className="font-ui text-xs text-emerald-700 dark:text-primary-fixed">
              {exportMessage}
            </p>
          )}
          {exportError && (
            <p role="alert" className="font-ui text-xs text-rose-700 dark:text-rose-300">
              {exportError}
            </p>
          )}

          {showDeleteConfirm && (
            <div className="rounded-2xl p-4 bg-rose-500/[0.07] dark:bg-rose-500/10 border border-rose-500/25 flex flex-col gap-3">
              <p className="font-ui text-xs text-rose-800 dark:text-rose-200 leading-relaxed">
                This permanently deletes your profile, saved reports, and active sessions. This action cannot be undone. Anonymized security audit logs remain without email or name PII for integrity.
              </p>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="delete-account-confirm-input" className="font-ui text-[11px] font-semibold text-rose-800 dark:text-rose-200">
                  Type <span className="font-mono">DELETE</span> to confirm (case-sensitive)
                </label>
                <input
                  id="delete-account-confirm-input"
                  type="text"
                  autoComplete="off"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="DELETE"
                  disabled={deleting}
                  className="w-full rounded-xl bg-white/80 dark:bg-black/25 border border-rose-500/30 px-3.5 py-2 font-ui text-xs text-on-surface dark:text-white placeholder:text-on-surface-variant/45 focus:outline-none focus:border-rose-500 disabled:opacity-50"
                />
              </div>

              {deleteError && (
                <p role="alert" className="font-ui text-xs text-rose-700 dark:text-rose-300">
                  {deleteError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowDeleteConfirm(false);
                    setDeleteConfirmText('');
                    setDeleteError(null);
                  }}
                  disabled={deleting}
                  className="px-4 py-1.5 rounded-full font-ui text-xs font-medium text-on-surface-variant dark:text-white/70 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  id="confirm-delete-account-btn"
                  type="button"
                  onClick={handleDeleteAccount}
                  disabled={deleting || deleteConfirmText !== 'DELETE'}
                  className="px-4 py-1.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white font-ui text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {deleting ? 'Deleting...' : 'Permanently delete'}
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
