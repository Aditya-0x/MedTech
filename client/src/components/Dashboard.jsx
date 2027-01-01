import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { API_BASE, parseJsonSafe } from '../utils/api';
import { formatDate } from '../utils/formatters';
import SessionsPanel from './SessionsPanel';
import Tooltip from './Tooltip';

const VERDICT_PILLS = {
  TRUE: {
    label: 'TRUE',
    badgeClass: 'text-emerald-800 dark:text-emerald-200 bg-emerald-500/12 border-emerald-600/25 dark:border-emerald-400/30',
    textClass: 'text-emerald-800 dark:text-emerald-200',
  },
  FALSE: {
    label: 'FALSE',
    badgeClass: 'text-rose-800 dark:text-rose-200 bg-rose-500/12 border-rose-600/25 dark:border-rose-400/30',
    textClass: 'text-rose-800 dark:text-rose-200',
  },
  MISLEADING: {
    label: 'MISLEADING',
    badgeClass: 'text-amber-800 dark:text-amber-200 bg-amber-500/15 border-amber-600/30 dark:border-amber-400/30',
    textClass: 'text-amber-800 dark:text-amber-200',
  },
  UNVERIFIED: {
    label: 'UNVERIFIED',
    badgeClass: 'text-on-surface-variant dark:text-stone-200 bg-stone-500/12 border-stone-500/25 dark:border-stone-400/30',
    textClass: 'text-on-surface-variant dark:text-stone-200',
  },
};

const VERDICT_FILTERS = ['ALL', 'TRUE', 'FALSE', 'MISLEADING', 'UNVERIFIED'];
const PAGE_SIZE = 12;

export default function Dashboard({ isAuthenticated = true, onSelectReport, onNavigateToVerify, onLogout }) {
  const [searchParams, setSearchParams] = useSearchParams();

  const initialQuery = searchParams.get('q') || '';
  const initialVerdict = VERDICT_FILTERS.includes((searchParams.get('verdict') || '').toUpperCase())
    ? searchParams.get('verdict').toUpperCase()
    : 'ALL';
  const initialSort = ['newest', 'oldest', 'confidence'].includes(searchParams.get('sort'))
    ? searchParams.get('sort')
    : 'newest';
  const parsedPage = Number.parseInt(searchParams.get('page') || '1', 10);
  const initialPage = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const [history, setHistory] = useState([]);
  const [pagination, setPagination] = useState({ page: initialPage, limit: PAGE_SIZE, total: 0, totalPages: 1, hasMore: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [showSessions, setShowSessions] = useState(false);
  const [searchInput, setSearchInput] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery.trim().toLowerCase());
  const [verdictFilter, setVerdictFilter] = useState(initialVerdict);
  const [sortBy, setSortBy] = useState(initialSort);
  const [page, setPage] = useState(initialPage);
  const abortControllerRef = useRef(null);

  const hasClientFilter = Boolean(debouncedQuery) || verdictFilter !== 'ALL' || sortBy !== 'newest';

  // Debounce search filter so typing stays instant without thrashing renders or URL history
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = searchInput.trim().toLowerCase();
      setDebouncedQuery(next);
      if (next) setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Keep filters, sort order, and page deep-linkable in URL query parameters
  useEffect(() => {
    const params = new URLSearchParams();
    if (debouncedQuery) params.set('q', debouncedQuery);
    if (verdictFilter !== 'ALL') params.set('verdict', verdictFilter);
    if (sortBy !== 'newest') params.set('sort', sortBy);
    if (!hasClientFilter && page > 1) params.set('page', String(page));
    setSearchParams(params, { replace: true });
  }, [debouncedQuery, verdictFilter, sortBy, page, hasClientFilter, setSearchParams]);

  const fetchHistory = useCallback(async () => {
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      // Backend caps saved history at 50 rows/user; fetch all 50 when filtering/sorting client-side
      const queryUrl = hasClientFilter
        ? `${API_BASE}/history?page=1&limit=50`
        : `${API_BASE}/history?page=${page}&limit=${PAGE_SIZE}`;
      const res = await fetch(queryUrl, {
        credentials: 'include',
        signal: controller.signal,
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load search history');
      setHistory(Array.isArray(data.history) ? data.history : []);
      if (data.pagination) {
        setPagination(data.pagination);
      } else {
        setPagination({
          page: 1,
          limit: PAGE_SIZE,
          total: Array.isArray(data.history) ? data.history.length : 0,
          totalPages: 1,
          hasMore: false,
        });
      }
    } catch (err) {
      if (err.name === 'AbortError') return;
      console.error(err);
      setError(err.message || 'Failed to load search history');
    } finally {
      if (abortControllerRef.current === controller) {
        setLoading(false);
      }
    }
  }, [isAuthenticated, hasClientFilter, page]);

  useEffect(() => {
    fetchHistory();
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [fetchHistory]);

  const handleDelete = async (e, id) => {
    e.stopPropagation();
    if (deletingId === id) return;

    const previousHistory = [...history];
    setError(null);
    setDeletingId(id);
    setHistory((prev) => prev.filter((item) => item.id !== id));

    try {
      const res = await fetch(`${API_BASE}/history/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) throw new Error(data.error || 'Failed to delete entry');
      setPagination((prev) => ({
        ...prev,
        total: Math.max(0, prev.total - 1),
      }));
      setSelectedIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    } catch (err) {
      console.error(err);
      setHistory(previousHistory);
      setError(`Could not remove report: ${err.message}`);
    } finally {
      setDeletingId(null);
    }
  };

  const toggleSelected = (e, id) => {
    e.stopPropagation();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const triggerDownload = (filename, content, mimeType) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const csvCell = (val) => {
    const str = String(val ?? '');
    const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const handleBulkExportJson = (items) => {
    const payload = items.map((item) => ({
      id: item.id,
      claim: item.claim,
      verdict: item.verdict?.verdict || 'UNVERIFIED',
      confidence: item.verdict?.confidence ?? item.confidence ?? 0,
      headline: item.verdict?.headline || '',
      savedAt: item.savedAt,
      sources: item.sources || [],
    }));
    triggerDownload(
      `medverify-archive-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
  };

  const handleBulkExportCsv = (items) => {
    const header = ['id', 'claim', 'verdict', 'confidence', 'headline', 'savedAt'].join(',');
    const rows = items.map((item) =>
      [
        csvCell(item.id),
        csvCell(item.claim),
        csvCell(item.verdict?.verdict || 'UNVERIFIED'),
        csvCell(item.verdict?.confidence ?? item.confidence ?? 0),
        csvCell(item.verdict?.headline || ''),
        csvCell(item.savedAt || ''),
      ].join(',')
    );
    triggerDownload(
      `medverify-archive-${new Date().toISOString().slice(0, 10)}.csv`,
      [header, ...rows].join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  const handleBulkDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    setError(null);
    const failed = [];
    const deleted = new Set();

    const BATCH_SIZE = 5;
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      const batch = ids.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map(async (id) => {
          try {
            const res = await fetch(`${API_BASE}/history/${encodeURIComponent(id)}`, {
              method: 'DELETE',
              credentials: 'include',
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            deleted.add(id);
          } catch {
            failed.push(id);
          }
        })
      );
    }

    if (deleted.size > 0) {
      setHistory((prev) => prev.filter((item) => !deleted.has(item.id)));
      setPagination((prev) => ({
        ...prev,
        total: Math.max(0, prev.total - deleted.size),
      }));
    }
    setSelectedIds(new Set(failed));
    if (failed.length > 0) {
      setError(`Could not remove ${failed.length} selected report(s).`);
    }
    setBulkBusy(false);
  };

  const filteredHistory = useMemo(() => {
    let items = history;

    if (verdictFilter !== 'ALL') {
      items = items.filter((item) => (item.verdict?.verdict || 'UNVERIFIED').toUpperCase() === verdictFilter);
    }

    if (debouncedQuery) {
      items = items.filter((item) => {
        const hay = `${item.claim || ''} ${item.verdict?.headline || ''} ${item.verdict?.verdict || ''}`.toLowerCase();
        return hay.includes(debouncedQuery);
      });
    }

    const sorted = [...items];
    if (sortBy === 'oldest') {
      sorted.sort((a, b) => new Date(a.savedAt || 0) - new Date(b.savedAt || 0));
    } else if (sortBy === 'confidence') {
      sorted.sort(
        (a, b) =>
          (Number(b.verdict?.confidence ?? b.confidence ?? 0) || 0) -
          (Number(a.verdict?.confidence ?? a.confidence ?? 0) || 0)
      );
    } else {
      sorted.sort((a, b) => new Date(b.savedAt || 0) - new Date(a.savedAt || 0));
    }
    return sorted;
  }, [history, verdictFilter, debouncedQuery, sortBy]);

  const visibleIds = filteredHistory.map((item) => item.id);
  const selectedVisibleCount = visibleIds.filter((id) => selectedIds.has(id)).length;
  const allVisibleSelected = visibleIds.length > 0 && selectedVisibleCount === visibleIds.length;
  const selectedItems = history.filter((item) => selectedIds.has(item.id));

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        visibleIds.forEach((id) => next.delete(id));
      } else {
        visibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const clearAllFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    setVerdictFilter('ALL');
    setSortBy('newest');
    setPage(1);
  };

  if (loading) {
    return (
      <div className="w-full max-w-6xl mx-auto px-6 py-12" aria-busy="true" aria-label="Loading clinical history">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-12 gap-4">
          <div className="space-y-3">
            <div className="h-9 w-56 rounded-md bg-surface-container-highest/70 animate-pulse" />
            <div className="h-4 w-80 max-w-full rounded bg-surface-container-highest/50 animate-pulse" />
          </div>
          <div className="h-10 w-36 rounded-lg bg-surface-container-highest/60 animate-pulse" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <div
              key={n}
              className="bg-surface-container-lowest border border-outline/10 rounded-lg p-6 h-56 flex flex-col justify-between animate-pulse"
            >
              <div className="flex justify-between items-center">
                <div className="h-6 w-24 rounded-full bg-surface-container-highest/70" />
                <div className="h-4 w-16 rounded bg-surface-container-highest/50" />
              </div>
              <div className="space-y-2.5">
                <div className="h-5 w-full rounded bg-surface-container-highest/65" />
                <div className="h-5 w-4/5 rounded bg-surface-container-highest/50" />
                <div className="h-3.5 w-3/5 rounded bg-surface-container-highest/40" />
              </div>
              <div className="h-4 w-28 rounded bg-surface-container-highest/40 pt-4 border-t border-outline-variant/20" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-6xl mx-auto px-6 py-12 animate-fade-in-up">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-6 gap-4">
        <div>
          <h2 className="font-headline text-4xl text-on-surface mb-2">Clinical History</h2>
          <p className="font-body text-on-surface-variant">
            Review, filter, and manage your past medical claim verifications
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          {(history.length > 0 || hasClientFilter) && (
            <div className="relative flex-1 min-w-[200px] md:w-64">
              <span className="material-symbols-outlined text-[18px] text-outline absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">search</span>
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Filter saved claims..."
                aria-label="Filter saved claims"
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-surface-container-lowest border border-outline/20 text-sm text-on-surface placeholder:text-outline focus:outline-none focus:border-primary/60"
              />
            </div>
          )}
          <Tooltip content={showSessions ? 'Hide active devices' : 'Manage logged-in devices'} position="bottom">
            <button
              type="button"
              onClick={() => setShowSessions((prev) => !prev)}
              aria-expanded={showSessions}
              aria-controls="sessions-panel"
              aria-label="Active Devices"
              title="Manage logged-in devices"
              className={`flex items-center gap-2 font-body text-sm px-4 py-2 rounded-lg transition-colors border whitespace-nowrap cursor-pointer ${
                showSessions
                  ? 'text-on-primary bg-primary border-primary'
                  : 'text-on-surface-variant bg-surface-container-lowest hover:bg-surface-container-high border-outline/20 hover:text-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-lg" aria-hidden="true">devices</span>
              Active Devices
            </button>
          </Tooltip>
          <Tooltip content="Refresh saved history" position="bottom">
            <button
              type="button"
              className="flex items-center gap-2 font-body text-sm text-primary bg-primary/10 hover:bg-primary/20 px-4 py-2 rounded-lg transition-colors border border-primary/20 whitespace-nowrap cursor-pointer"
              onClick={fetchHistory}
              title="Refresh history"
              aria-label="Refresh history"
            >
              <span className="material-symbols-outlined text-lg" aria-hidden="true">sync</span>
              Sync Database
            </button>
          </Tooltip>
        </div>
      </div>

      <p className="font-ui text-xs text-on-surface-variant/80 -mt-3 mb-6">
        Export your account data as JSON or permanently delete your account anytime under{' '}
        <span className="font-semibold text-on-surface">Edit Profile</span>.
      </p>

      {showSessions && <SessionsPanel onCurrentSessionRevoked={onLogout} />}

      {/* Verdict filter pills + Sort control */}
      {(history.length > 0 || hasClientFilter) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-8">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by verdict">
            {VERDICT_FILTERS.map((v) => {
              const active = verdictFilter === v;
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => {
                    setVerdictFilter(v);
                    setPage(1);
                  }}
                  aria-pressed={active}
                  className={`px-3 py-1 rounded-full font-ui text-xs font-medium transition-colors cursor-pointer border ${
                    active
                      ? 'bg-primary text-on-primary border-primary'
                      : 'bg-surface-container-lowest border-outline/20 text-on-surface-variant hover:border-primary/40 hover:text-on-surface'
                  }`}
                >
                  {v === 'ALL' ? 'All verdicts' : v}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <label htmlFor="history-sort" className="font-ui text-xs text-on-surface-variant whitespace-nowrap">
              Sort
            </label>
            <select
              id="history-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-outline/20 font-ui text-xs text-on-surface focus:outline-none focus:border-primary/60 cursor-pointer"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="confidence">Highest confidence</option>
            </select>
            {hasClientFilter && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="font-ui text-xs font-semibold text-primary hover:underline whitespace-nowrap cursor-pointer ml-1"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="bg-error-container text-on-error-container p-4 rounded-xl mb-8 font-body flex items-center gap-3 border border-error/20">
          <span className="material-symbols-outlined text-error">warning</span>
          <span>{error}</span>
        </div>
      )}

      {filteredHistory.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-surface-container-lowest border border-outline/15 font-ui text-xs">
          <label className="inline-flex items-center gap-2 text-on-surface-variant cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={toggleSelectAllVisible}
              className="accent-primary w-3.5 h-3.5 cursor-pointer"
            />
            <span>
              {selectedIds.size > 0
                ? `${selectedIds.size} selected`
                : `Select all (${filteredHistory.length})`}
            </span>
          </label>

          {selectedIds.size > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleBulkExportJson(selectedItems)}
                className="px-3 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-on-surface font-medium cursor-pointer"
              >
                Export JSON
              </button>
              <button
                type="button"
                onClick={() => handleBulkExportCsv(selectedItems)}
                className="px-3 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-on-surface font-medium cursor-pointer"
              >
                Export CSV
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={handleBulkDelete}
                className="px-3 py-1 rounded-full bg-error-container text-on-error-container font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {bulkBusy ? 'Deleting...' : `Delete (${selectedIds.size})`}
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="text-on-surface-variant hover:text-on-surface px-1 cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}
        </div>
      )}

      {history.length === 0 && !hasClientFilter ? (
        <div className="bg-surface-container-lowest border border-outline/10 rounded-lg p-12 text-center flex flex-col items-center">
          <div className="w-20 h-20 bg-secondary-container text-on-secondary-container rounded-full flex items-center justify-center text-4xl mb-6">
            <span className="material-symbols-outlined text-5xl">science</span>
          </div>
          <h3 className="font-headline text-2xl text-on-surface mb-3">No verified claims in your history</h3>
          <p className="font-body text-on-surface-variant mb-8 max-w-md">
            Begin testing medical and nutritional claims using our parallel Deep-Science Synthesis engines.
          </p>
          <button
            type="button"
            className="bg-primary-container text-white px-8 py-3 rounded-full font-body font-bold hover:bg-primary-container/90 transition-colors cursor-pointer"
            onClick={onNavigateToVerify}
          >
            Verify a Claim Now →
          </button>
        </div>
      ) : filteredHistory.length === 0 ? (
        <div className="bg-surface-container-lowest border border-outline/10 rounded-lg p-10 text-center flex flex-col items-center">
          <p className="font-body text-on-surface-variant mb-4">
            No saved reports match the current filters.
          </p>
          <button
            type="button"
            className="font-body text-sm font-semibold text-primary hover:underline cursor-pointer"
            onClick={clearAllFilters}
          >
            Clear filters
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredHistory.map((item) => {
              const verdict = (item.verdict?.verdict || 'UNVERIFIED').toUpperCase();
              const pill = VERDICT_PILLS[verdict] || VERDICT_PILLS.UNVERIFIED;
              const confidence = item.verdict?.confidence ?? item.confidence ?? 0;
              const savedDateLabel = formatDate(item.savedAt);

              const isSelected = selectedIds.has(item.id);
              return (
                <div
                  key={item.id}
                  className={`bg-surface-container-lowest border rounded-lg p-6 hover:border-primary/40 transition-all duration-300 cursor-pointer flex flex-col justify-between group relative ${
                    isSelected ? 'border-primary ring-1 ring-primary/30' : 'border-outline/10'
                  }`}
                  onClick={() => onSelectReport(item)}
                >
                  <div className="absolute top-0 right-0 w-32 h-32 bg-gradient-to-br from-primary/5 to-transparent rounded-bl-full rounded-tr-lg pointer-events-none transition-opacity opacity-0 group-hover:opacity-100"></div>

                  <div>
                    <div className="flex justify-between items-center mb-6 gap-2">
                      <div className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(e) => toggleSelected(e, item.id)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`Select report: ${item.claim}`}
                          className="accent-primary w-3.5 h-3.5 cursor-pointer shrink-0"
                        />
                        <span
                          className={`font-body text-xs font-bold tracking-wider px-3 py-1 rounded-full border ${pill.badgeClass}`}
                        >
                          {pill.label}
                        </span>
                      </div>
                      <span className={`font-body text-xs font-semibold tabular-nums ${pill.textClass}`}>
                        {confidence}% Conf.
                      </span>
                    </div>

                    <h3 className="font-headline text-xl text-on-surface mb-3 leading-snug line-clamp-3">
                      "{item.claim}"
                    </h3>

                    <p className="font-body text-sm text-on-surface-variant line-clamp-2">
                      {item.verdict?.headline}
                    </p>
                  </div>

                  <div className="flex justify-between items-center mt-6 pt-4 border-t border-outline-variant/30">
                    <span className="font-body text-xs text-secondary flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[14px]">calendar_today</span>
                      {savedDateLabel}
                    </span>
                    <Tooltip content="Remove from history" position="top">
                      <button
                        type="button"
                        className="text-outline hover:text-error transition-colors p-2 rounded-full hover:bg-error-container/50 disabled:opacity-50 cursor-pointer"
                        onClick={(e) => handleDelete(e, item.id)}
                        disabled={deletingId === item.id}
                        title="Remove from history"
                        aria-label="Remove from history"
                      >
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">delete</span>
                      </button>
                    </Tooltip>
                  </div>
                </div>
              );
            })}
          </div>

          {!hasClientFilter && pagination.totalPages > 1 && (
            <div className="mt-10 flex items-center justify-between gap-4 font-ui text-xs text-on-surface-variant">
              <span>
                Page {pagination.page} of {pagination.totalPages} · {pagination.total} saved
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pagination.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-4 py-1.5 rounded-full bg-surface-container-lowest border border-outline/20 hover:border-primary/40 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={!pagination.hasMore}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-4 py-1.5 rounded-full bg-surface-container-lowest border border-outline/20 hover:border-primary/40 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
