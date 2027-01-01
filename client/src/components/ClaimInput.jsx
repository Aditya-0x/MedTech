import React, { useCallback, useEffect, useRef, useState } from 'react';
import ImageRedactorModal from './ImageRedactorModal';
import Tooltip from './Tooltip';

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];
const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10MB

export default function ClaimInput({
  onVerify,
  onSubmitPayload,
  onStop,
  isLoading = false,
  docked = false,
  suggestedClaim = '',
  placeholder = 'Ask a clinical claim...',
  attachedPlaceholder = 'Add optional context about this screenshot...',
  ctaLabel = 'Verify',
  uploadTitle = 'Add screenshot (PNG, JPG, WEBP, GIF)',
  uploadAriaLabel = 'Add screenshot',
  inputAriaLabel = 'Medical claim input',
  minLength = 10,
  maxLength = 5000,
  draftKey = '',
  onFileChange,
  onTextChange,
  afterSlot = null,
}) {
  const storageKey = draftKey ? `medverify_draft_${draftKey}` : '';
  const [claim, setClaim] = useState(() => {
    if (!storageKey) return '';
    try {
      return sessionStorage.getItem(storageKey) || '';
    } catch {
      return '';
    }
  });
  const [draftRestored, setDraftRestored] = useState(() => {
    if (!storageKey) return false;
    try {
      return Boolean(sessionStorage.getItem(storageKey)?.trim());
    } catch {
      return false;
    }
  });
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [isRedactorOpen, setIsRedactorOpen] = useState(false);
  const [redactorMode, setRedactorMode] = useState('edit'); // 'edit' | 'review'
  const [isRedacted, setIsRedacted] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [fileError, setFileError] = useState(null);
  const fileInputRef = useRef(null);
  const textInputRef = useRef(null);

  useEffect(() => {
    if (suggestedClaim) {
      setClaim(suggestedClaim);
      setDraftRestored(false);
      textInputRef.current?.focus();
    }
  }, [suggestedClaim]);

  // Autosave text-only draft in sessionStorage (never store uploaded images for privacy)
  useEffect(() => {
    if (!storageKey) return;
    try {
      if (claim.trim()) {
        sessionStorage.setItem(storageKey, claim);
      } else {
        sessionStorage.removeItem(storageKey);
      }
    } catch {
      // Ignore quota/storage errors in restricted browsing modes
    }
  }, [claim, storageKey]);

  const handleFile = useCallback((candidate) => {
    if (!candidate) return;
    setFileError(null);

    if (!ALLOWED_IMAGE_TYPES.includes(candidate.type)) {
      setFileError('Unsupported file format. Please choose a JPG, JPEG, PNG, WEBP, or GIF image.');
      return;
    }

    if (candidate.size > MAX_IMAGE_SIZE) {
      setFileError('Screenshot exceeds 10MB limit. Please choose a smaller image.');
      return;
    }

    setFile(candidate);
    setIsRedacted(false);
    setIsRedactorOpen(false);
    onFileChange?.(true);
    const reader = new FileReader();
    reader.onload = (e) => setPreview(e.target.result);
    reader.readAsDataURL(candidate);
  }, [onFileChange]);

  const clearFile = () => {
    setFile(null);
    setPreview(null);
    setIsRedacted(false);
    setIsRedactorOpen(false);
    setFileError(null);
    onFileChange?.(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const dispatchSubmission = useCallback(
    (selectedFile, selectedPreview, didConsent = false) => {
      const currentText = claim.trim();

      if (onSubmitPayload) {
        onSubmitPayload({
          text: currentText,
          file: selectedFile,
          previewUrl: selectedPreview,
          imageConsent: Boolean(selectedFile && didConsent),
        });
      } else if (selectedFile) {
        const formData = new FormData();
        formData.append('image', selectedFile);
        formData.append('imageConsent', didConsent ? 'true' : 'false');
        if (currentText) formData.append('claim', currentText);
        onVerify(formData);
      } else {
        onVerify({ claim: currentText });
      }

      // Reset input immediately after sending so the docked bar opens empty for follow-ups
      setClaim('');
      onTextChange?.('');
      setDraftRestored(false);
      if (storageKey) {
        try {
          sessionStorage.removeItem(storageKey);
        } catch {}
      }
      clearFile();
    },
    [claim, onSubmitPayload, onVerify, storageKey]
  );

  const handleRedactionApply = useCallback(
    (redactedFile, redactedPreviewUrl, meta = {}) => {
      setIsRedactorOpen(false);
      if (!redactedFile) return;

      if (redactedFile.size > MAX_IMAGE_SIZE) {
        setFileError('Redacted screenshot exceeds 10MB limit. Please crop tighter or choose a smaller image.');
        return;
      }

      setFileError(null);
      if (meta.submitImmediately) {
        dispatchSubmission(redactedFile, redactedPreviewUrl, true);
        return;
      }

      setFile(redactedFile);
      setPreview(redactedPreviewUrl);
      if (meta.didModify) setIsRedacted(true);
    },
    [dispatchSubmission]
  );

  const canSubmit = !isLoading && (Boolean(file) || claim.trim().length >= minLength);

  const handleSubmit = (e) => {
    if (e) e.preventDefault();
    if (!canSubmit) return;

    // Open clean review/redact/consent sheet before uploading any image
    if (file && preview) {
      setRedactorMode('review');
      setIsRedactorOpen(true);
      return;
    }

    dispatchSubmission(null, null, false);
  };

  const handlePaste = useCallback(
    (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          e.preventDefault();
          handleFile(item.getAsFile());
          break;
        }
      }
    },
    [handleFile]
  );

  const onDrop = useCallback(
    (e) => {
      e.preventDefault();
      setDragOver(false);
      handleFile(e.dataTransfer.files?.[0]);
    },
    [handleFile]
  );

  const containerWidth = docked ? 'max-w-3xl' : 'max-w-2xl';
  const rowClasses = docked
    ? 'min-h-[54px] sm:min-h-[58px] px-2.5 py-1.5'
    : 'min-h-[66px] sm:min-h-[72px] px-3 py-2.5';
  const buttonSizeClasses = docked ? 'w-9 h-9 sm:w-10 sm:h-10' : 'w-11 h-11 sm:w-12 sm:h-12';

  return (
    <div className={`relative w-full ${containerWidth} mx-auto`}>
      <form
        autoComplete="off"
        onSubmit={handleSubmit}
        onPaste={handlePaste}
        onDrop={onDrop}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        className={`relative w-full ${
          file ? 'rounded-[28px]' : `${rowClasses} rounded-full`
        } backdrop-blur-xl border flex ${
          file ? 'flex-col' : 'items-center gap-2 sm:gap-2.5'
        } transition-all duration-300 ${
          file
            ? 'focus-within:border-black/[0.12] dark:focus-within:border-white/[0.12]'
            : 'focus-within:border-primary/50'
        } ${
          docked
            ? 'bg-white/95 dark:bg-[#1a1d1c]/95 shadow-[0_8px_32px_rgba(0,0,0,0.12)] dark:shadow-[0_12px_40px_rgba(0,0,0,0.55)] border-black/[0.08] dark:border-white/[0.08]'
            : 'bg-surface-container-lowest/90 shadow-float border-outline-variant/40 dark:border-white/[0.07]'
        } ${dragOver ? 'border-primary bg-primary/5 scale-[1.01]' : ''}`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          className="hidden"
          onChange={(e) => handleFile(e.target.files?.[0])}
          disabled={isLoading}
        />

        {file && preview ? (
          <>
            {/* Row 1: Pure borderless photo tile (inspired by Gemini composer) */}
            <div className="px-4 pt-4 pb-1 flex items-start">
              <div className="relative group shrink-0">
                <button
                  type="button"
                  id="open-redactor-btn"
                  onClick={() => {
                    setRedactorMode('edit');
                    setIsRedactorOpen(true);
                  }}
                  disabled={isLoading}
                  title={isRedacted ? 'Redacted — click to edit' : 'Click to redact or crop'}
                  aria-label="Edit attached image"
                  className={`block w-20 h-20 sm:w-[88px] sm:h-[88px] rounded-[18px] overflow-hidden transition-transform cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-not-allowed ${
                    isRedacted ? 'ring-1 ring-primary/50 dark:ring-primary-fixed/50' : ''
                  }`}
                >
                  <img
                    src={preview}
                    alt={file.name || 'Attached photo'}
                    width="88"
                    height="88"
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover block"
                  />
                </button>
                <button
                  type="button"
                  onClick={clearFile}
                  disabled={isLoading}
                  aria-label="Remove image"
                  title="Remove image"
                  className="photo-remove-btn absolute top-1.5 right-1.5 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-md text-white/95 flex items-center justify-center transition-opacity cursor-pointer"
                >
                  <svg viewBox="0 0 16 16" fill="none" className="w-3 h-3" aria-hidden="true">
                    <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Row 2: Uncluttered full-width input aligned to photo's left edge */}
            <div className="px-4 pt-2 pb-1">
              <input
                ref={textInputRef}
                id="claim-input"
                name="medverify_query"
                type="text"
                autoComplete="off"
                value={claim}
                onChange={(e) => {
                  setClaim(e.target.value);
                  onTextChange?.(e.target.value);
                  if (draftRestored) setDraftRestored(false);
                }}
                placeholder={attachedPlaceholder}
                maxLength={maxLength}
                disabled={isLoading}
                aria-label={inputAriaLabel}
                className="w-full appearance-none bg-transparent border-none outline-none focus:outline-none focus-visible:outline-none focus:ring-0 py-1 text-sm sm:text-[15px] font-ui placeholder-on-surface-variant/55 dark:placeholder-white/45 text-on-surface dark:text-white"
              />
            </div>

            {/* Row 3: Calm bottom action bar (+ left, action pill right) */}
            <div className="px-3 pb-3 pt-1 flex items-center justify-between gap-2">
              <Tooltip content="Replace photo" position="top" className="shrink-0">
                <button
                  type="button"
                  id="add-screenshot-btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isLoading}
                  title="Replace photo"
                  aria-label="Replace attached image"
                  className="w-9 h-9 shrink-0 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-on-surface-variant dark:text-white/75 hover:text-primary dark:hover:text-primary-fixed flex items-center justify-center transition-colors disabled:opacity-45 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[21px]">add</span>
                </button>
              </Tooltip>

              {isLoading && onStop ? (
                <Tooltip content="Stop request" position="top" className="shrink-0">
                  <button
                    id="stop-loading-btn"
                    type="button"
                    onClick={onStop}
                    title="Stop"
                    aria-label="Stop request"
                    className="w-9 h-9 shrink-0 rounded-full bg-black/[0.07] dark:bg-white/[0.12] hover:bg-black/[0.12] dark:hover:bg-white/[0.2] text-on-surface dark:text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <span className="w-3 h-3 rounded-[3px] bg-current" aria-hidden="true" />
                  </button>
                </Tooltip>
              ) : (
                <button
                  id="verify-claim-btn"
                  type="submit"
                  disabled={!canSubmit}
                  className="shrink-0 px-5 h-9 rounded-full font-ui text-xs sm:text-sm font-semibold whitespace-nowrap flex items-center justify-center transition-all duration-200 bg-primary text-on-primary hover:opacity-90 cursor-pointer shadow-xs disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {ctaLabel}
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            {/* "+" attachment button */}
            <Tooltip content={uploadTitle} position="top" className="shrink-0">
              <button
                type="button"
                id="add-screenshot-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={isLoading}
                title={uploadTitle}
                aria-label={uploadAriaLabel}
                className={`${buttonSizeClasses} shrink-0 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-on-surface-variant dark:text-white/75 hover:text-primary dark:hover:text-primary-fixed flex items-center justify-center transition-colors disabled:opacity-45 cursor-pointer`}
              >
                <span className="material-symbols-outlined text-[21px]">add</span>
              </button>
            </Tooltip>

            {/* Prompt Input */}
            <input
              ref={textInputRef}
              id="claim-input"
              name="medverify_query"
              type="text"
              autoComplete="off"
              value={claim}
              onChange={(e) => {
                setClaim(e.target.value);
                onTextChange?.(e.target.value);
                if (draftRestored) setDraftRestored(false);
              }}
              placeholder={placeholder}
              maxLength={maxLength}
              disabled={isLoading}
              aria-label={inputAriaLabel}
              className="flex-1 min-w-0 appearance-none bg-transparent border-none outline-none focus:outline-none focus-visible:outline-none focus:ring-0 px-1 py-1.5 text-sm sm:text-[15px] font-ui placeholder-on-surface-variant/55 dark:placeholder-white/45 text-on-surface dark:text-white"
            />

            {/* Submit CTA or Stop Square button */}
            {isLoading && onStop ? (
              <Tooltip content="Stop request" position="top" className="shrink-0">
                <button
                  id="stop-loading-btn"
                  type="button"
                  onClick={onStop}
                  title="Stop"
                  aria-label="Stop request"
                  className={`${buttonSizeClasses} shrink-0 rounded-full bg-black/[0.07] dark:bg-white/[0.12] hover:bg-black/[0.12] dark:hover:bg-white/[0.2] text-on-surface dark:text-white flex items-center justify-center transition-colors cursor-pointer`}
                >
                  <span className="w-3 h-3 rounded-[3px] bg-current" aria-hidden="true" />
                </button>
              </Tooltip>
            ) : (
              <button
                id="verify-claim-btn"
                type="submit"
                disabled={!canSubmit}
                className={`shrink-0 ${
                  docked ? 'px-5 h-9 sm:h-10' : 'px-6 sm:px-7 h-11 sm:h-12'
                } rounded-full font-ui text-xs sm:text-sm font-semibold whitespace-nowrap flex items-center justify-center transition-all duration-200 ${
                  canSubmit
                    ? 'bg-primary text-on-primary hover:opacity-90 cursor-pointer shadow-xs'
                    : 'bg-black/[0.05] dark:bg-white/[0.07] text-on-surface-variant/55 dark:text-white/40 cursor-not-allowed'
                }`}
              >
                {ctaLabel}
              </button>
            )}
          </>
        )}
      </form>

      {draftRestored && claim.trim() && (
        <div className="mt-2 flex items-center justify-center gap-2 font-ui text-[11px] text-on-surface-variant/75 dark:text-white/55">
          <span>Draft restored</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => {
              setClaim('');
              setDraftRestored(false);
              if (storageKey) {
                try {
                  sessionStorage.removeItem(storageKey);
                } catch {}
              }
              textInputRef.current?.focus();
            }}
            className="text-primary dark:text-primary-fixed hover:underline font-medium cursor-pointer"
          >
            Clear
          </button>
        </div>
      )}

      {fileError && (
        <div
          role="alert"
          className="mt-3 bg-error-container text-on-error-container px-4 py-2.5 rounded-2xl max-w-xl mx-auto text-xs sm:text-sm font-body flex items-center gap-2.5 border border-error/20"
        >
          <span className="material-symbols-outlined text-error text-base">error</span>
          <span>{fileError}</span>
        </div>
      )}

      {afterSlot}

      <ImageRedactorModal
        isOpen={isRedactorOpen}
        file={file}
        previewUrl={preview}
        mode={redactorMode}
        submitLabel={ctaLabel}
        onApply={handleRedactionApply}
        onClose={() => setIsRedactorOpen(false)}
      />
    </div>
  );
}
