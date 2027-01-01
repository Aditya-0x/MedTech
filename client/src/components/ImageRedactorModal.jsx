import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Tooltip from './Tooltip';

const MAX_EXPORT_DIM = 2400;
const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10MB
const MIN_RECT_NORM = 0.01;
const DISPLAY_BLOCK_PX = 16;

const TOOLS = [
  { id: 'blackout', label: 'Blackout', icon: 'ink_highlighter' },
  { id: 'pixelate', label: 'Pixelate', icon: 'blur_on' },
  { id: 'crop', label: 'Crop', icon: 'crop' },
];

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function normalizeRect(start, end) {
  const x1 = clamp01(start.x);
  const y1 = clamp01(start.y);
  const x2 = clamp01(end.x);
  const y2 = clamp01(end.y);
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
  };
}

function isValidRect(rect) {
  return Boolean(rect && rect.w >= MIN_RECT_NORM && rect.h >= MIN_RECT_NORM);
}

function buildRedactedFilename(originalName, mimeType) {
  const ext = mimeType === 'image/png' ? '.png' : '.jpg';
  const raw = (originalName || '').trim();
  if (!raw) return `image-redacted${ext}`;
  const lastDot = raw.lastIndexOf('.');
  const base = (lastDot > 0 ? raw.slice(0, lastDot) : raw).replace(/-redacted$/i, '') || 'image';
  return `${base}-redacted${ext}`;
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not export the redacted image.'));
      },
      mimeType,
      quality
    );
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not generate preview for the redacted image.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Replaces [rx, ry, rw, rh] on ctx with a coarse block-averaged mosaic sourced
 * from sourceCanvas. Progressive halving prevents sparse bilinear skipping on
 * high-resolution photos so every pixel inside each block contributes.
 */
function pixelateRegion(ctx, sourceCanvas, rx, ry, rw, rh, blockPx) {
  const x = Math.max(0, Math.floor(rx));
  const y = Math.max(0, Math.floor(ry));
  const right = Math.min(sourceCanvas.width, Math.ceil(rx + rw));
  const bottom = Math.min(sourceCanvas.height, Math.ceil(ry + rh));
  const w = right - x;
  const h = bottom - y;
  if (w <= 0 || h <= 0) return;

  const safeBlock = Math.max(4, blockPx);
  const tinyW = Math.max(1, Math.round(w / safeBlock));
  const tinyH = Math.max(1, Math.round(h / safeBlock));

  let curr = document.createElement('canvas');
  curr.width = w;
  curr.height = h;
  const firstCtx = curr.getContext('2d');
  if (!firstCtx) return;
  firstCtx.drawImage(sourceCanvas, x, y, w, h, 0, 0, w, h);

  while (curr.width > tinyW * 2 || curr.height > tinyH * 2) {
    const nextW = Math.max(tinyW, Math.floor(curr.width / 2));
    const nextH = Math.max(tinyH, Math.floor(curr.height / 2));
    const step = document.createElement('canvas');
    step.width = nextW;
    step.height = nextH;
    const stepCtx = step.getContext('2d');
    if (!stepCtx) break;
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = 'high';
    stepCtx.drawImage(curr, 0, 0, curr.width, curr.height, 0, 0, nextW, nextH);
    curr = step;
  }

  const tiny = document.createElement('canvas');
  tiny.width = tinyW;
  tiny.height = tinyH;
  const tinyCtx = tiny.getContext('2d');
  if (!tinyCtx) return;
  tinyCtx.imageSmoothingEnabled = true;
  tinyCtx.imageSmoothingQuality = 'high';
  tinyCtx.drawImage(curr, 0, 0, curr.width, curr.height, 0, 0, tinyW, tinyH);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tiny, 0, 0, tinyW, tinyH, x, y, w, h);
  ctx.restore();
}

function drawBlackoutRect(ctx, maxW, maxH, rx, ry, rw, rh) {
  const x = Math.max(0, Math.floor(rx));
  const y = Math.max(0, Math.floor(ry));
  const right = Math.min(maxW, Math.ceil(rx + rw));
  const bottom = Math.min(maxH, Math.ceil(ry + rh));
  const w = right - x;
  const h = bottom - y;
  if (w <= 0 || h <= 0) return;
  ctx.fillStyle = '#000000';
  ctx.fillRect(x, y, w, h);
}

export default function ImageRedactorModal({
  isOpen,
  file,
  previewUrl,
  mode = 'edit',
  submitLabel = 'Scan',
  onApply,
  onClose,
}) {
  const [tool, setTool] = useState('blackout');
  const [redactions, setRedactions] = useState([]);
  const [crop, setCrop] = useState(null);
  const [activeDrag, setActiveDrag] = useState(null);
  const [imgSize, setImgSize] = useState({ w: 0, h: 0 });
  const [displaySize, setDisplaySize] = useState({ w: 0, h: 0 });
  const [stageWidth, setStageWidth] = useState(640);
  const [loadError, setLoadError] = useState(null);
  const [applyError, setApplyError] = useState(null);
  const [applying, setApplying] = useState(false);

  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const imageRef = useRef(null);
  const dragRef = useRef(null);

  // Reset editing state whenever the modal opens for an image
  useEffect(() => {
    if (!isOpen || !previewUrl) return;
    setTool('blackout');
    setRedactions([]);
    setCrop(null);
    setActiveDrag(null);
    dragRef.current = null;
    setImgSize({ w: 0, h: 0 });
    setDisplaySize({ w: 0, h: 0 });
    setLoadError(null);
    setApplyError(null);
    setApplying(false);
    imageRef.current = null;

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      imageRef.current = img;
      setImgSize({
        w: img.naturalWidth || img.width,
        h: img.naturalHeight || img.height,
      });
    };
    img.onerror = () => {
      if (cancelled) return;
      setLoadError('Could not load this image for redaction. Please try another file.');
    };
    img.src = previewUrl;

    return () => {
      cancelled = true;
    };
  }, [isOpen, previewUrl]);

  // Track stage container width so canvas scales responsively while keeping aspect ratio
  useEffect(() => {
    if (!isOpen) return;
    const el = stageRef.current;
    if (!el) return;

    const measure = () => {
      const style = window.getComputedStyle(el);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const available = Math.max(220, Math.floor(el.clientWidth - padX));
      setStageWidth(available);
    };

    measure();
    let observer;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(el);
    }
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [isOpen]);

  // Compute CSS display dimensions preserving exact natural aspect ratio within viewport without modal scroll
  useEffect(() => {
    if (!isOpen || !imgSize.w || !imgSize.h) return;
    const maxH = Math.max(180, Math.floor(window.innerHeight * 0.48));
    const maxW = Math.max(220, stageWidth);
    const scale = Math.min(maxW / imgSize.w, maxH / imgSize.h, 2.5);
    setDisplaySize({
      w: Math.max(1, Math.round(imgSize.w * scale)),
      h: Math.max(1, Math.round(imgSize.h * scale)),
    });
  }, [isOpen, imgSize, stageWidth]);

  // Escape closes modal unless an export is actively running
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e) => {
      if (e.key === 'Escape' && !applying) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, applying, onClose]);

  // Render preview canvas whenever image, redactions, crop, or active drag updates
  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (!isOpen || !canvas || !img || !displaySize.w || !displaySize.h) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pxW = Math.max(1, Math.round(displaySize.w * dpr));
    const pxH = Math.max(1, Math.round(displaySize.h * dpr));
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pxW, pxH);
    ctx.drawImage(img, 0, 0, pxW, pxH);

    const blockPx = DISPLAY_BLOCK_PX * dpr;

    for (const item of redactions) {
      const rx = item.x * pxW;
      const ry = item.y * pxH;
      const rw = item.w * pxW;
      const rh = item.h * pxH;
      if (item.mode === 'blackout') {
        drawBlackoutRect(ctx, pxW, pxH, rx, ry, rw, rh);
      } else if (item.mode === 'pixelate') {
        pixelateRegion(ctx, canvas, rx, ry, rw, rh, blockPx);
      }
    }

    // Active drag preview for blackout / pixelate
    if (activeDrag && activeDrag.mode !== 'crop' && isValidRect(activeDrag.rect)) {
      const rx = activeDrag.rect.x * pxW;
      const ry = activeDrag.rect.y * pxH;
      const rw = activeDrag.rect.w * pxW;
      const rh = activeDrag.rect.h * pxH;
      if (activeDrag.mode === 'blackout') {
        drawBlackoutRect(ctx, pxW, pxH, rx, ry, rw, rh);
      } else if (activeDrag.mode === 'pixelate') {
        pixelateRegion(ctx, canvas, rx, ry, rw, rh, blockPx);
      }
      ctx.save();
      ctx.strokeStyle = '#50dcbc';
      ctx.lineWidth = Math.max(1.5, 1.5 * dpr);
      ctx.setLineDash([5 * dpr, 4 * dpr]);
      ctx.strokeRect(rx + dpr / 2, ry + dpr / 2, Math.max(0, rw - dpr), Math.max(0, rh - dpr));
      ctx.restore();
    }

    // Dark scrim + dashed emerald border for crop preview (active drag overrides existing crop visually)
    const previewCrop = activeDrag?.mode === 'crop' ? activeDrag.rect : crop;
    if (previewCrop && isValidRect(previewCrop)) {
      const cx = Math.round(previewCrop.x * pxW);
      const cy = Math.round(previewCrop.y * pxH);
      const cw = Math.round(previewCrop.w * pxW);
      const ch = Math.round(previewCrop.h * pxH);

      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
      ctx.fillRect(0, 0, pxW, cy);
      ctx.fillRect(0, cy + ch, pxW, Math.max(0, pxH - (cy + ch)));
      ctx.fillRect(0, cy, cx, ch);
      ctx.fillRect(cx + cw, cy, Math.max(0, pxW - (cx + cw)), ch);

      ctx.strokeStyle = 'rgba(80, 220, 188, 0.85)';
      ctx.lineWidth = Math.max(1.5, 1.5 * dpr);
      ctx.setLineDash([6 * dpr, 5 * dpr]);
      ctx.strokeRect(cx + dpr / 2, cy + dpr / 2, Math.max(0, cw - dpr), Math.max(0, ch - dpr));

      // Crisp L-shaped corner handles matching native photo croppers
      ctx.setLineDash([]);
      ctx.strokeStyle = '#71f9d8';
      ctx.lineWidth = Math.max(2.5, 2.5 * dpr);
      ctx.lineCap = 'round';
      const arm = Math.max(10 * dpr, Math.min(18 * dpr, cw * 0.2, ch * 0.2));
      const x1 = cx + dpr;
      const y1 = cy + dpr;
      const x2 = cx + cw - dpr;
      const y2 = cy + ch - dpr;
      ctx.beginPath();
      ctx.moveTo(x1, y1 + arm); ctx.lineTo(x1, y1); ctx.lineTo(x1 + arm, y1);
      ctx.moveTo(x2 - arm, y1); ctx.lineTo(x2, y1); ctx.lineTo(x2, y1 + arm);
      ctx.moveTo(x1, y2 - arm); ctx.lineTo(x1, y2); ctx.lineTo(x1 + arm, y2);
      ctx.moveTo(x2 - arm, y2); ctx.lineTo(x2, y2); ctx.lineTo(x2, y2 - arm);
      ctx.stroke();
      ctx.restore();
    }
  }, [isOpen, displaySize, redactions, crop, activeDrag]);

  const getNormalizedPoint = useCallback((e) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return null;
    return {
      x: clamp01((e.clientX - bounds.left) / bounds.width),
      y: clamp01((e.clientY - bounds.top) / bounds.height),
    };
  }, []);

  const handlePointerDown = (e) => {
    if (applying || loadError || !imgSize.w) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;

    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    const drag = { pointerId: e.pointerId, mode: tool, start: pt, rect: { x: pt.x, y: pt.y, w: 0, h: 0 } };
    dragRef.current = drag;
    setActiveDrag(drag);
    setApplyError(null);
  };

  const handlePointerMove = (e) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;

    e.preventDefault();
    const updated = { ...drag, rect: normalizeRect(drag.start, pt) };
    dragRef.current = updated;
    setActiveDrag(updated);
  };

  const finishDrag = (e, commit) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}

    let finalRect = drag.rect;
    if (commit) {
      const pt = getNormalizedPoint(e);
      if (pt) finalRect = normalizeRect(drag.start, pt);
    }

    dragRef.current = null;
    setActiveDrag(null);

    if (!commit || !isValidRect(finalRect)) return;

    if (drag.mode === 'crop') {
      setCrop(finalRect);
    } else {
      setRedactions((prev) => [...prev, { ...finalRect, mode: drag.mode }]);
    }
  };

  const handleUndo = () => {
    if (applying) return;
    if (tool === 'crop') {
      setCrop(null);
    } else {
      setRedactions((prev) => prev.slice(0, -1));
    }
  };

  const handleReset = () => {
    if (applying) return;
    setRedactions([]);
    setCrop(null);
    setActiveDrag(null);
    dragRef.current = null;
    setApplyError(null);
  };

  const handleApply = async () => {
    const img = imageRef.current;
    if (applying || !img || !imgSize.w || !imgSize.h) return;

    const hasEdits = redactions.length > 0 || Boolean(crop && isValidRect(crop));

    // Always re-encode through a fresh canvas (even on unmodified review) to strip EXIF/GPS metadata
    setApplying(true);
    setApplyError(null);

    try {
      const natW = imgSize.w;
      const natH = imgSize.h;
      const activeCrop = crop && isValidRect(crop) ? crop : { x: 0, y: 0, w: 1, h: 1 };

      const sx = Math.max(0, Math.round(activeCrop.x * natW));
      const sy = Math.max(0, Math.round(activeCrop.y * natH));
      const sw = Math.max(1, Math.min(natW - sx, Math.round(activeCrop.w * natW)));
      const sh = Math.max(1, Math.min(natH - sy, Math.round(activeCrop.h * natH)));

      const scale = Math.min(1, MAX_EXPORT_DIM / Math.max(sw, sh));
      const outW = Math.max(1, Math.round(sw * scale));
      const outH = Math.max(1, Math.round(sh * scale));

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not initialize image canvas.');
      }

      // Drawing onto a fresh canvas strips all EXIF/GPS camera metadata automatically
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

      // Match display ~16px block size in export pixel space
      const dispW = Math.max(displaySize.w || 640, 1);
      const exportBlockPx = Math.max(8, Math.round(DISPLAY_BLOCK_PX * (natW / dispW) * (outW / sw)));

      for (const item of redactions) {
        const ix = (item.x * natW - sx) * (outW / sw);
        const iy = (item.y * natH - sy) * (outH / sh);
        const iw = item.w * natW * (outW / sw);
        const ih = item.h * natH * (outH / sh);

        if (ix + iw <= 0 || iy + ih <= 0 || ix >= outW || iy >= outH) continue;

        if (item.mode === 'blackout') {
          drawBlackoutRect(ctx, outW, outH, ix, iy, iw, ih);
        } else if (item.mode === 'pixelate') {
          pixelateRegion(ctx, outCanvas, ix, iy, iw, ih, exportBlockPx);
        }
      }

      let outputMime = file?.type === 'image/png' ? 'image/png' : 'image/jpeg';
      let blob = await canvasToBlob(outCanvas, outputMime, 0.92);

      if (outputMime === 'image/png' && blob.size > MAX_IMAGE_SIZE) {
        // Composite over white before JPEG fallback so transparent pixels don't turn black
        const jpgCanvas = document.createElement('canvas');
        jpgCanvas.width = outW;
        jpgCanvas.height = outH;
        const jpgCtx = jpgCanvas.getContext('2d');
        if (jpgCtx) {
          jpgCtx.fillStyle = '#ffffff';
          jpgCtx.fillRect(0, 0, outW, outH);
          jpgCtx.drawImage(outCanvas, 0, 0);
          blob = await canvasToBlob(jpgCanvas, 'image/jpeg', 0.92);
        } else {
          blob = await canvasToBlob(outCanvas, 'image/jpeg', 0.92);
        }
        outputMime = 'image/jpeg';
      }

      const finalMime = blob.type || outputMime;
      const safeName = buildRedactedFilename(file?.name, finalMime);
      const redactedFile = new File([blob], safeName, { type: finalMime });
      const redactedPreviewUrl = await blobToDataUrl(blob);

      onApply?.(redactedFile, redactedPreviewUrl, {
        submitImmediately: mode === 'review',
        didModify: hasEdits,
      });
    } catch (err) {
      setApplyError(err?.message || 'Failed to apply redaction. Please try again.');
    } finally {
      setApplying(false);
    }
  };

  if (!isOpen || !previewUrl) return null;

  const canUndo = tool === 'crop' ? Boolean(crop) : redactions.length > 0;
  const canReset = redactions.length > 0 || Boolean(crop);
  const canApply = Boolean(imgSize.w && imgSize.h) && !loadError && !applying;

  const isReview = mode === 'review';
  const applyLabel = applying
    ? 'Processing...'
    : isReview
      ? redactions.length === 0 && !crop
        ? `Allow & ${submitLabel}`
        : redactions.length === 0 && crop
          ? `Crop & ${submitLabel}`
          : `Redact & ${submitLabel}`
      : redactions.length === 0 && crop
        ? 'Apply Crop'
        : redactions.length > 0 && crop
          ? 'Apply Crop & Redaction'
          : 'Apply Redaction';

  const modalNode = (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/55 backdrop-blur-md p-3 sm:p-4 animate-fade-in-up"
      onClick={() => !applying && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="redactor-modal-title"
        className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto custom-scrollbar rounded-3xl bg-white/94 dark:bg-[#111514]/90 backdrop-blur-2xl border border-black/[0.07] dark:border-white/[0.08] shadow-[0_24px_80px_rgba(0,0,0,0.42)] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Subtle TruMeds ambient corner glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -left-20 w-64 h-64 rounded-full opacity-25 dark:opacity-20 blur-3xl"
          style={{ background: 'radial-gradient(circle, rgba(80,220,188,0.55) 0%, transparent 70%)' }}
        />

        {/* Header */}
        <div className="relative flex items-start justify-between gap-4 px-5 sm:px-6 pt-5 pb-3.5 border-b border-black/[0.05] dark:border-white/[0.06]">
          <div className="min-w-0">
            <h2 id="redactor-modal-title" className="font-headline text-xl font-normal tracking-tight text-on-surface dark:text-white leading-tight">
              {isReview ? 'Review before scanning' : 'Redact & crop'}
            </h2>
            <p className="font-ui text-xs text-on-surface-variant/80 dark:text-white/55 mt-1">
              {isReview
                ? 'Sent unscrubbed to Mistral / Gemini OCR. Drag to hide personal info or crop (strips EXIF/GPS).'
                : 'Drag over names, phone numbers, ABHA IDs, or QR codes. Applying also strips camera EXIF/GPS metadata.'}
            </p>
          </div>
          <Tooltip content="Close (Esc)" position="bottom-end" className="shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={applying}
              aria-label="Close redaction dialog"
              className="w-8 h-8 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-on-surface-variant dark:text-white/60 hover:text-on-surface dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40"
            >
              <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" aria-hidden="true">
                <path d="M6 6L18 18M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
          </Tooltip>
        </div>

        {/* Body */}
        <div className="relative px-5 sm:px-6 py-4 flex flex-col gap-3.5">
          {/* Segmented inline pill toolbar (mirrors TruMeds Overview | Savings & Safety | Pharmacies) */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div role="group" aria-label="Redaction tools" className="inline-flex items-center gap-1">
              {TOOLS.map((item) => {
                const active = tool === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    disabled={applying}
                    onClick={() => setTool(item.id)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-ui text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                      active
                        ? 'bg-black/[0.07] dark:bg-white/[0.11] text-on-surface dark:text-white'
                        : 'text-on-surface-variant/75 dark:text-white/55 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.035] dark:hover:bg-white/[0.05]'
                    }`}
                  >
                    {item.id === 'blackout' && (
                      <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5 shrink-0" aria-hidden="true">
                        <rect x="4" y="6" width="16" height="12" rx="2.5" fill="currentColor" fillOpacity={active ? 0.9 : 0.6} />
                      </svg>
                    )}
                    {item.id === 'pixelate' && (
                      <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5 shrink-0" aria-hidden="true">
                        <rect x="4" y="4" width="6" height="6" rx="1" fill="currentColor" fillOpacity="0.9" />
                        <rect x="14" y="4" width="6" height="6" rx="1" fill="currentColor" fillOpacity="0.4" />
                        <rect x="4" y="14" width="6" height="6" rx="1" fill="currentColor" fillOpacity="0.4" />
                        <rect x="14" y="14" width="6" height="6" rx="1" fill="currentColor" fillOpacity="0.9" />
                      </svg>
                    )}
                    {item.id === 'crop' && (
                      <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5 shrink-0" aria-hidden="true">
                        <path d="M6 2V16C6 17.1046 6.89543 18 8 18H22" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                        <path d="M2 6H16C17.1046 6 18 6.89543 18 8V22" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                      </svg>
                    )}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 font-ui text-[11px] text-on-surface-variant/65 dark:text-white/45 tabular-nums">
              <span>
                {redactions.length} {redactions.length === 1 ? 'box' : 'boxes'}
              </span>
              {crop && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-primary dark:text-primary-fixed font-medium">Crop active</span>
                </>
              )}
            </div>
          </div>

          {tool === 'pixelate' && (
            <p className="font-ui text-[11px] text-on-surface-variant/75 dark:text-white/55">
              Tip: Blackout is stronger than pixelate for hiding names, phone numbers, and IDs.
            </p>
          )}

          {(loadError || applyError) && (
            <div
              role="alert"
              className="rounded-2xl px-4 py-2.5 text-xs font-ui bg-error-container text-on-error-container border border-error/20 flex items-center gap-2"
            >
              <span className="material-symbols-outlined text-[16px] shrink-0">error</span>
              <span>{loadError || applyError}</span>
            </div>
          )}

          {/* Soft translucent canvas mat */}
          <div
            ref={stageRef}
            className="w-full min-h-[200px] rounded-2xl bg-black/[0.03] dark:bg-white/[0.025] border border-black/[0.05] dark:border-white/[0.06] p-3 flex items-center justify-center overflow-hidden"
          >
            {loadError ? (
              <p className="font-ui text-xs text-on-surface-variant dark:text-white/60 py-10 text-center">
                Image preview unavailable.
              </p>
            ) : !displaySize.w ? (
              <div className="flex items-center gap-2 py-12 font-ui text-xs text-on-surface-variant dark:text-white/55">
                <span className="material-symbols-outlined text-[16px] animate-spin">progress_activity</span>
                <span>Loading image...</span>
              </div>
            ) : (
              <canvas
                ref={canvasRef}
                role="img"
                aria-label="Interactive image redaction canvas. Drag to apply the selected tool."
                style={{ width: `${displaySize.w}px`, height: `${displaySize.h}px` }}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={(e) => finishDrag(e, true)}
                onPointerCancel={(e) => finishDrag(e, false)}
                className="block rounded-sm shadow-[0_8px_32px_rgba(0,0,0,0.28)] cursor-crosshair touch-none select-none max-h-[48vh] max-w-full"
              />
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="relative flex flex-wrap items-center justify-between gap-3 px-5 sm:px-6 py-3.5 border-t border-black/[0.05] dark:border-white/[0.06]">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleUndo}
              disabled={!canUndo || applying}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full hover:bg-black/[0.045] dark:hover:bg-white/[0.07] font-ui text-xs font-medium text-on-surface-variant dark:text-white/65 hover:text-on-surface dark:hover:text-white transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5" aria-hidden="true">
                <path d="M9 14L4 9L9 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M4 9H15C18.3137 9 21 11.6863 21 15C21 17.7614 18.7614 20 16 20H12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
              <span>Undo</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              disabled={!canReset || applying}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full hover:bg-black/[0.045] dark:hover:bg-white/[0.07] font-ui text-xs font-medium text-on-surface-variant dark:text-white/65 hover:text-on-surface dark:hover:text-white transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5" aria-hidden="true">
                <path d="M4 12A8 8 0 1 1 6.3 17.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                <path d="M4 16V12H8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Reset</span>
            </button>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={applying}
              className="px-4 py-1.5 rounded-full font-ui text-xs font-medium text-on-surface-variant dark:text-white/60 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.045] dark:hover:bg-white/[0.07] transition-colors cursor-pointer disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              id="apply-redaction-btn"
              type="button"
              onClick={handleApply}
              disabled={!canApply}
              className="px-5 py-2 rounded-full bg-primary text-on-primary font-ui text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {applyLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
