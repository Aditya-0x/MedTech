import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { API_BASE, parseJsonSafe } from '../utils/api';
import { formatCurrency } from '../utils/formatters';
import ClaimInput from './ClaimInput';
import { DockedPromptShell, InlineThinkingLine, UserPromptBubble } from './ConversationTurn';
import { ExternalArrowIcon, PhoneIcon, PinIcon, ShieldAlertIcon } from './GlassPrimitives';
import Tooltip from './Tooltip';

const TRUMEDS_TABS = ['overview', 'savings', 'pharmacies'];

const SAMPLE_MEDICINES = [
  'Dolo 650',
  'Augmentin 625 Duo',
  'Pan-D',
  'Lipitor 20mg',
  'Azithral 500',
  'Metformin 500mg',
];

function isSafeHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

function TruMedsResponseBlock({ data, theme, gpsAddress }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = TRUMEDS_TABS.includes(searchParams.get('tab'))
    ? searchParams.get('tab')
    : 'overview';
  const [activeTab, setActiveTab] = useState(initialTab);
  const [pharmacyFilter, setPharmacyFilter] = useState('all'); // 'all' | 'partners' | 'phone'

  const handleTabChange = (tabId) => {
    setActiveTab(tabId);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (tabId === 'overview') next.delete('tab');
        else next.set('tab', tabId);
        return next;
      },
      { replace: true }
    );
  };

  if (!data?.report) return null;

  const { report } = data;
  const pharmacyList = Array.isArray(data.pharmacies) ? data.pharmacies : [];
  const hasPhoneEntry = (shop) => {
    const rawPhone = typeof shop.phone === 'string' ? shop.phone.trim() : '';
    const sanitizedTel = rawPhone.replace(/[^\d+]/g, '');
    return Boolean(rawPhone && rawPhone !== 'Call not listed' && sanitizedTel);
  };
  const partnerCount = pharmacyList.filter((shop) => Boolean(shop.isPartner)).length;
  const phoneCount = pharmacyList.filter(hasPhoneEntry).length;
  const visiblePharmacies = pharmacyList.filter((shop) => {
    if (pharmacyFilter === 'partners') return Boolean(shop.isPartner);
    if (pharmacyFilter === 'phone') return hasPhoneEntry(shop);
    return true;
  });
  const brandPrice = Number(report.avgPriceBrand) || 0;
  const genericPrice = Number(report.avgPriceGeneric) || 0;
  const genericBarWidth = brandPrice > 0
    ? Math.max(0, Math.min(100, (genericPrice / brandPrice) * 100))
    : 0;
  const savingsPct = Math.max(0, Math.min(100, Number(report.savingsPercentage) || 0));
  const safetyPrecautions = Array.isArray(report.safetyPrecautions) ? report.safetyPrecautions : [];

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'savings', label: 'Savings & Safety' },
    { id: 'pharmacies', label: `Pharmacies (${pharmacyList.length})` },
  ];

  return (
    <article className="w-full flex flex-col gap-5 text-left animate-fade-in-up" id="trumeds-results">
      {/* Subtle Top Context Line (matches Gemini "Saturday · Punjab") */}
      <div className="flex flex-wrap items-center gap-2 font-ui text-xs text-on-surface-variant dark:text-white/60">
        {report.therapeuticClass && (
          <span className="font-medium text-primary dark:text-primary-fixed">{report.therapeuticClass}</span>
        )}
        {report.therapeuticClass && gpsAddress && <span aria-hidden="true">·</span>}
        {gpsAddress && <span>{gpsAddress}</span>}
      </div>

      {/* Hero Row: Large Clean Generic Equivalence + Segmented Inline Pill Tabs */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2
              className="font-ui text-3xl sm:text-[2.25rem] font-normal tracking-[-0.03em] bg-clip-text text-transparent leading-tight"
              style={{
                backgroundImage:
                  theme === 'dark'
                    ? 'linear-gradient(95deg, #71f9d8 0%, #50dcbc 58%, #fda4af 100%)'
                    : 'linear-gradient(95deg, #005142 0%, #006b58 60%, #b45364 100%)',
              }}
            >
              {report.genericName}
            </h2>
            {report.dosageFormulation && (
              <span className="font-ui text-xs sm:text-sm text-on-surface-variant dark:text-white/55">
                {report.dosageFormulation}
              </span>
            )}
          </div>
          {report.brandName && (
            <p className="font-ui text-xs sm:text-[13px] text-on-surface-variant/80 dark:text-white/60 mt-1">
              Equivalent for <span className="text-on-surface dark:text-white font-medium">{report.brandName}</span>
            </p>
          )}
        </div>

        {/* Inline Segmented Tabs (mirrors Gemini [Temperature | Precipitation | Wind]) */}
        <div className="inline-flex items-center gap-1 self-start md:self-auto shrink-0" role="tablist" aria-label="Medicine sections">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleTabChange(tab.id)}
                className={`px-3.5 py-1.5 rounded-full font-ui text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-black/[0.07] dark:bg-white/[0.11] text-on-surface dark:text-white'
                    : 'text-on-surface-variant/75 dark:text-white/55 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.035] dark:hover:bg-white/[0.05]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Open Canvas Tab Body (no heavy card boxes!) */}
      {activeTab === 'overview' && (
        <div className="flex flex-col gap-5 animate-fade-in-up">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="font-body text-[15px] sm:text-base text-on-surface/85 dark:text-white/80 leading-relaxed max-w-[62ch]">
              {report.clinicalUsage || 'Ask your doctor or pharmacist how this medicine applies to you.'}
            </p>

            {brandPrice > 0 && genericPrice > 0 && (
              <div className="shrink-0 inline-flex items-center gap-2 self-start px-3.5 py-1.5 rounded-full bg-emerald-500/12 border border-emerald-500/25 font-ui text-xs font-semibold text-emerald-800 dark:text-primary-fixed tabular-nums">
                <span>Save {savingsPct}%</span>
                <span aria-hidden="true">·</span>
                <span>
                  {formatCurrency(genericPrice, { currency: 'INR', maximumFractionDigits: 0 })} vs{' '}
                  {formatCurrency(brandPrice, { currency: 'INR', maximumFractionDigits: 0 })}
                </span>
              </div>
            )}
          </div>

          {/* Horizontal Top Pharmacies Strip (mirrors Gemini 4pm | 5pm | 6pm columns cleanly) */}
          {pharmacyList.length > 0 && (
            <div className="pt-4 border-t border-black/[0.06] dark:border-white/[0.08]">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {pharmacyList.slice(0, 3).map((shop) => {
                  const hasCoords =
                    shop.latitude !== null &&
                    shop.latitude !== undefined &&
                    shop.longitude !== null &&
                    shop.longitude !== undefined;
                  const fallbackMapUrl = hasCoords
                    ? `https://www.google.com/maps/search/?api=1&query=${shop.latitude},${shop.longitude}`
                    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${shop.name || 'Pharmacy'} ${shop.address || ''}`.trim())}`;
                  const directionsUrl = isSafeHttpUrl(shop.website) ? shop.website : fallbackMapUrl;

                  return (
                    <div key={shop.id} className="flex flex-col gap-1">
                      <span className="font-ui text-xs font-semibold text-primary dark:text-primary-fixed tabular-nums">
                        {shop.distanceKm} km away
                      </span>
                      <p className="font-ui text-[13px] font-medium text-on-surface dark:text-white leading-snug line-clamp-2">
                        {shop.name}
                      </p>
                      <a
                        href={directionsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-ui text-xs text-on-surface-variant dark:text-white/60 hover:text-primary dark:hover:text-primary-fixed transition-colors mt-0.5"
                      >
                        <span>Directions</span>
                        <ExternalArrowIcon />
                      </a>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {safetyPrecautions.length > 0 && (
            <div className="pt-3 border-t border-rose-500/20 flex items-start gap-2.5 text-rose-700 dark:text-rose-300">
              <ShieldAlertIcon className="w-4 h-4 mt-0.5 shrink-0" />
              <p className="font-body text-xs sm:text-[13px] leading-relaxed">
                {safetyPrecautions[0]}
              </p>
            </div>
          )}
        </div>
      )}

      {activeTab === 'savings' && (
        <div className="flex flex-col gap-5 pt-2 animate-fade-in-up">
          {brandPrice > 0 && genericPrice > 0 ? (
            <div className="flex flex-col gap-3.5 max-w-lg font-ui">
              <div className="flex items-center justify-between text-xs sm:text-sm">
                <span className="text-on-surface-variant dark:text-white/70">Estimated Savings per strip of 10</span>
                <span className="font-semibold text-primary dark:text-primary-fixed tabular-nums">Save {savingsPct}%</span>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-on-surface-variant dark:text-white/65">Brand Name Avg</span>
                  <span className="font-semibold text-rose-700 dark:text-rose-300 tabular-nums">
                    {formatCurrency(brandPrice, { currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-black/[0.06] dark:bg-white/[0.08] rounded-full overflow-hidden">
                  <div className="h-full w-full rounded-full" style={{ background: 'linear-gradient(90deg, #be123c 0%, #fb7185 100%)' }} />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-on-surface-variant dark:text-white/65">Generic Estimate</span>
                  <span className="font-semibold text-primary dark:text-primary-fixed tabular-nums">
                    {formatCurrency(genericPrice, { currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-black/[0.06] dark:bg-white/[0.08] rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-700"
                    style={{ width: `${genericBarWidth}%`, background: 'linear-gradient(90deg, #006b58 0%, #50dcbc 100%)' }}
                  />
                </div>
              </div>
            </div>
          ) : (
            <p className="font-body text-sm text-on-surface-variant dark:text-white/70">
              Retail MRP benchmarks were not returned for this formulation. Ask a nearby Jan Aushadhi Kendra or chemist for current pricing.
            </p>
          )}

          <div className="pt-4 border-t border-black/[0.06] dark:border-white/[0.08]">
            <p className="font-ui text-xs font-semibold uppercase tracking-[0.06em] text-rose-700 dark:text-rose-300 mb-2.5">
              Safety Basics
            </p>
            <ul className="space-y-2 font-body text-sm text-on-surface-variant dark:text-white/75 leading-relaxed">
              {safetyPrecautions.length > 0 ? (
                safetyPrecautions.slice(0, 3).map((prec, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500 dark:bg-rose-400 mt-2 shrink-0" />
                    <span>{prec}</span>
                  </li>
                ))
              ) : (
                <li>Confirm dosage and timing with a licensed doctor or pharmacist before switching.</li>
              )}
            </ul>
          </div>
        </div>
      )}

      {activeTab === 'pharmacies' && (
        <div className="flex flex-col pt-1 animate-fade-in-up">
          {pharmacyList.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pb-3" role="group" aria-label="Filter pharmacies">
              {[
                { id: 'all', label: `All (${pharmacyList.length})` },
                { id: 'partners', label: `Savings Partners (${partnerCount})` },
                { id: 'phone', label: `Has Phone (${phoneCount})` },
              ].map((opt) => {
                const active = pharmacyFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setPharmacyFilter(opt.id)}
                    className={`px-3 py-1 rounded-full font-ui text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-primary text-on-primary'
                        : 'bg-black/[0.04] dark:bg-white/[0.06] text-on-surface-variant dark:text-white/65 hover:text-on-surface dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-col divide-y divide-black/[0.06] dark:divide-white/[0.08]">
          {visiblePharmacies.length > 0 ? (
            visiblePharmacies.map((shop) => {
              const rawPhone = typeof shop.phone === 'string' ? shop.phone.trim() : '';
              const sanitizedTel = rawPhone.replace(/[^\d+]/g, '');
              const hasPhone = Boolean(rawPhone && rawPhone !== 'Call not listed' && sanitizedTel);
              const hasCoords =
                shop.latitude !== null &&
                shop.latitude !== undefined &&
                shop.longitude !== null &&
                shop.longitude !== undefined;
              const fallbackMapUrl = hasCoords
                ? `https://www.google.com/maps/search/?api=1&query=${shop.latitude},${shop.longitude}`
                : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${shop.name || 'Pharmacy'} ${shop.address || ''}`.trim())}`;
              const directionsUrl = isSafeHttpUrl(shop.website) ? shop.website : fallbackMapUrl;

              return (
                <div key={shop.id} className="py-4 first:pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <span className="font-ui text-sm font-semibold text-on-surface dark:text-white">
                        {shop.name}
                      </span>
                      <span className="font-ui text-xs text-primary dark:text-primary-fixed font-medium tabular-nums">
                        {shop.distanceKm} km
                      </span>
                      {shop.isPartner && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-500/25 font-ui text-[10px] font-semibold uppercase text-emerald-800 dark:text-primary-fixed">
                          Savings Partner
                        </span>
                      )}
                    </div>
                    <p className="font-body text-xs text-on-surface-variant dark:text-white/60 flex items-start gap-1.5">
                      <PinIcon className="w-3.5 h-3.5 mt-0.5 shrink-0 opacity-70" />
                      <span className="line-clamp-2">{shop.address}</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {hasPhone && (
                      <a
                        href={`tel:${sanitizedTel}`}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-ui text-xs font-medium bg-black/[0.045] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-on-surface dark:text-white transition-colors"
                        title={rawPhone}
                      >
                        <PhoneIcon />
                        <span>Call</span>
                      </a>
                    )}
                    <a
                      href={directionsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-ui text-xs font-semibold bg-primary/12 dark:bg-primary-fixed/15 hover:bg-primary/20 dark:hover:bg-primary-fixed/22 text-primary dark:text-primary-fixed transition-colors"
                    >
                      <span>Directions</span>
                      <ExternalArrowIcon />
                    </a>
                  </div>
                </div>
              );
            })
          ) : (
            <p className="py-4 font-body text-sm text-on-surface-variant dark:text-white/60">
              {pharmacyList.length > 0
                ? 'No pharmacies match the selected filter.'
                : 'No pharmacies found within the current search radius.'}
            </p>
          )}
          </div>
        </div>
      )}
    </article>
  );
}

export default function GenericFinder({ theme, sidebarExpanded = false, resetSignal = 0, onStageChange }) {
  const navigate = useNavigate();

  const [suggestedBrand, setSuggestedBrand] = useState('');
  const [exploreIndex, setExploreIndex] = useState(-1);
  const [turns, setTurns] = useState([]);

  const [latitude, setLatitude] = useState(null);
  const [longitude, setLongitude] = useState(null);
  const [gpsStatus, setGpsStatus] = useState('checking'); // 'checking' | 'active' | 'denied'
  const [gpsAddress, setGpsAddress] = useState('');

  const locationAbortRef = useRef(null);
  const searchAbortRef = useRef(null);

  const isAnyLoading = turns.some((t) => t.isLoading);
  const gpsTooltipText =
    gpsStatus === 'active'
      ? `GPS active (${gpsAddress || 'Current Location'}) — click to refresh`
      : gpsStatus === 'checking'
        ? 'Detecting your current location...'
        : 'Defaulting to Bengaluru — click to retry browser GPS';

  useEffect(() => {
    fetchCoordinates();
    return () => {
      if (locationAbortRef.current) locationAbortRef.current.abort();
      if (searchAbortRef.current) searchAbortRef.current.abort();
    };
  }, []);

  useEffect(() => {
    if (resetSignal > 0) {
      if (searchAbortRef.current) searchAbortRef.current.abort();
      setTurns([]);
      setSuggestedBrand('');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [resetSignal]);

  useEffect(() => {
    if (!onStageChange) return;
    if (turns.length === 0) onStageChange('hero');
    else onStageChange('thread');

    return () => onStageChange('hero');
  }, [turns.length, onStageChange]);

  const resolveLocationName = async (lat, lng) => {
    if (locationAbortRef.current) {
      locationAbortRef.current.abort();
    }
    const controller = new AbortController();
    locationAbortRef.current = controller;

    try {
      const res = await fetch(
        `${API_BASE}/generic/location?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`,
        { signal: controller.signal }
      );
      if (!res.ok) return;
      const data = await parseJsonSafe(res);
      if (data?.locationName) {
        setGpsAddress(data.locationName);
      }
    } catch {
      // Ignore abort / network hiccup; friendly label remains displayed
    }
  };

  const fetchCoordinates = () => {
    setGpsStatus('checking');
    setGpsAddress('Locating...');
    if (!navigator.geolocation) {
      setGpsStatus('denied');
      setLatitude(12.9716);
      setLongitude(77.5946);
      setGpsAddress('Bengaluru');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        setLatitude(lat);
        setLongitude(lng);
        setGpsStatus('active');
        setGpsAddress('Current Location');
        resolveLocationName(lat, lng);
      },
      (err) => {
        console.warn('GPS Denied:', err);
        setGpsStatus('denied');
        setLatitude(12.9716);
        setLongitude(77.5946);
        setGpsAddress('Bengaluru');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleExploreSample = () => {
    const nextIdx = (exploreIndex + 1) % SAMPLE_MEDICINES.length;
    setExploreIndex(nextIdx);
    setSuggestedBrand(SAMPLE_MEDICINES[nextIdx]);
  };

  const handleEditPrompt = (text) => {
    setSuggestedBrand('');
    requestAnimationFrame(() => setSuggestedBrand(text));
  };

  const handleStopRequest = () => {
    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
    }
  };

  const handleMedicineSubmit = async ({ text, file, previewUrl }) => {
    if (!file && !text) return;

    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
    }
    const controller = new AbortController();
    searchAbortRef.current = controller;

    const turnId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setSuggestedBrand('');
    setTurns((prev) => [
      ...prev,
      {
        id: turnId,
        query: text,
        hasImage: Boolean(file),
        imagePreview: previewUrl || null,
        isLoading: true,
        error: null,
        result: null,
      },
    ]);

    requestAnimationFrame(() => {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
    });

    const formData = new FormData();
    if (file) {
      formData.append('image', file);
    } else {
      formData.append('brandSearch', text);
    }
    if (latitude !== null && latitude !== undefined) {
      formData.append('latitude', String(latitude));
    }
    if (longitude !== null && longitude !== undefined) {
      formData.append('longitude', String(longitude));
    }

    try {
      const response = await fetch(`${API_BASE}/generic/analyze`, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });
      const data = await parseJsonSafe(response);
      if (!response.ok) throw new Error(data.error || 'Server error during drug analysis.');

      setTurns((prev) =>
        prev.map((t) => (t.id === turnId ? { ...t, isLoading: false, result: data } : t))
      );
    } catch (err) {
      const errorMsg =
        err.name === 'AbortError'
          ? 'Search stopped.'
          : err.message || 'Something went wrong while communicating with TruMeds.';
      setTurns((prev) =>
        prev.map((t) => (t.id === turnId ? { ...t, isLoading: false, error: errorMsg } : t))
      );
    }
  };

  // Initial Hero State (when no search turns yet)
  if (turns.length === 0) {
    return (
      <>
        <section className="relative w-full flex-1 flex items-center justify-center px-4 sm:px-8 py-10 overflow-hidden">
          <div className="relative z-10 w-full max-w-2xl mx-auto flex flex-col items-center text-center animate-fade-in-up md:-mt-8">
            <h1
              className="font-headline text-3xl sm:text-4xl md:text-[2.75rem] font-normal tracking-tight mb-2 bg-clip-text text-transparent"
              style={{
                backgroundImage:
                  theme === 'dark'
                    ? 'linear-gradient(95deg, #71f9d8 0%, #50dcbc 52%, #fda4af 100%)'
                    : 'linear-gradient(95deg, #005142 0%, #006b58 55%, #b45364 100%)',
              }}
            >
              TruMeds is ready
            </h1>
            <p className="font-body text-sm sm:text-base text-on-surface-variant mb-3.5 max-w-xl">
              Find affordable generics and nearby pharmacies from a name or photo.
            </p>

            <button
              type="button"
              id="explore-medicine-btn"
              onClick={handleExploreSample}
              className="mb-3.5 px-5 py-1.5 rounded-full bg-surface-container-high/80 hover:bg-surface-container-highest border border-outline-variant/35 font-body text-xs font-medium text-on-surface transition-colors cursor-pointer"
            >
              Explore
            </button>

            <ClaimInput
              onSubmitPayload={handleMedicineSubmit}
              isLoading={isAnyLoading}
              suggestedClaim={suggestedBrand}
              draftKey="trumeds"
              placeholder="Enter a brand medicine name or upload a strip..."
              attachedPlaceholder="Add optional medicine name or context..."
              ctaLabel="Search"
              uploadTitle="Upload prescription or medicine photo (PNG, JPG, WEBP, GIF)"
              uploadAriaLabel="Upload medicine or prescription image"
              inputAriaLabel="Medicine name input"
              minLength={2}
            />

            <div className="mt-4 flex items-center justify-center gap-2" role="group" aria-label="Workspace mode">
              <button
                type="button"
                onClick={() => navigate('/')}
                className="px-4 py-1.5 rounded-full font-body text-xs font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high/60 transition-colors cursor-pointer"
              >
                Claims
              </button>
              <span className="px-4 py-1.5 rounded-full bg-surface-container-high border border-outline-variant/35 font-body text-xs font-semibold text-on-surface">
                TruMeds
              </span>
            </div>
          </div>
        </section>

        {/* Bottom-right location name pill */}
        <div className="fixed bottom-12 right-4 sm:bottom-4 sm:right-6 z-30">
          <Tooltip content={gpsTooltipText} position="left">
            <button
              type="button"
              id="trumeds-location-pill"
              onClick={fetchCoordinates}
              aria-label={gpsTooltipText}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-white/80 dark:bg-white/[0.06] backdrop-blur-xl border border-black/[0.08] dark:border-white/[0.1] font-ui text-xs font-medium text-on-surface-variant dark:text-white/75 hover:text-on-surface dark:hover:text-white transition-colors shadow-xs cursor-pointer"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  gpsStatus === 'active'
                    ? 'bg-primary dark:bg-primary-fixed'
                    : gpsStatus === 'checking'
                      ? 'bg-primary dark:bg-primary-fixed animate-pulse'
                      : 'bg-secondary'
                }`}
              />
              <span>{gpsAddress || 'Locating...'}</span>
            </button>
          </Tooltip>
        </div>
      </>
    );
  }

  // Gemini-Style Thread Canvas + Bottom Docked Pill
  return (
    <>
      <div className="w-full max-w-3xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6 pb-40 flex flex-col gap-8">
        {turns.map((turn) => (
          <div key={turn.id} className="w-full flex flex-col gap-6">
            <UserPromptBubble
              text={turn.query}
              imagePreview={turn.imagePreview}
              fallbackLabel="Uploaded medicine photo"
              onEdit={handleEditPrompt}
            />

            {turn.isLoading && (
              <InlineThinkingLine mode="trumeds" hasImage={turn.hasImage} />
            )}

            {!turn.isLoading && turn.error && (
              <p className="font-ui text-sm text-rose-600 dark:text-rose-300 py-1">
                {turn.error}
              </p>
            )}

            {!turn.isLoading && turn.result && (
              <TruMedsResponseBlock
                data={turn.result}
                theme={theme}
                gpsAddress={gpsAddress}
              />
            )}
          </div>
        ))}
      </div>

      {/* Bottom-right location name pill on desktop beside docked bar */}
      <div className="hidden xl:inline-flex fixed bottom-5 right-6 z-30">
        <Tooltip content={gpsTooltipText} position="left">
          <button
            type="button"
            id="trumeds-location-pill"
            onClick={fetchCoordinates}
            aria-label={gpsTooltipText}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-white/80 dark:bg-white/[0.06] backdrop-blur-xl border border-black/[0.08] dark:border-white/[0.1] font-ui text-xs font-medium text-on-surface-variant dark:text-white/75 hover:text-on-surface dark:hover:text-white transition-colors shadow-xs cursor-pointer"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                gpsStatus === 'active'
                  ? 'bg-primary dark:bg-primary-fixed'
                  : gpsStatus === 'checking'
                    ? 'bg-primary dark:bg-primary-fixed animate-pulse'
                    : 'bg-secondary'
              }`}
            />
            <span>{gpsAddress || 'Locating...'}</span>
          </button>
        </Tooltip>
      </div>

      <DockedPromptShell
        sidebarExpanded={sidebarExpanded}
        disclaimer="TruMeds provides generic info & pharmacy estimates · Always verify with a pharmacist."
      >
        <ClaimInput
          docked
          onSubmitPayload={handleMedicineSubmit}
          onStop={handleStopRequest}
          isLoading={isAnyLoading}
          suggestedClaim={suggestedBrand}
          placeholder="Search another medicine or upload a prescription..."
          attachedPlaceholder="Add optional medicine name..."
          ctaLabel="Search"
          uploadTitle="Upload prescription or medicine photo (PNG, JPG, WEBP, GIF)"
          uploadAriaLabel="Upload medicine or prescription image"
          inputAriaLabel="Medicine name input"
          minLength={2}
        />
      </DockedPromptShell>
    </>
  );
}
