import React, { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE, parseJsonSafe } from '../utils/api';

const VERDICT_PILLS = {
  TRUE: { label: 'TRUE', color: '#006b58', bg: 'rgba(0, 107, 88, 0.12)' },
  FALSE: { label: 'FALSE', color: '#ba1a1a', bg: 'rgba(186, 26, 26, 0.12)' },
  MISLEADING: { label: 'MISLEADING', color: '#9a5b00', bg: 'rgba(255, 171, 64, 0.16)' },
  UNVERIFIED: { label: 'UNVERIFIED', color: '#50453e', bg: 'rgba(104, 92, 85, 0.12)' }
};

export default function Dashboard({ userToken, onSelectReport, onNavigateToVerify }) {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const abortControllerRef = useRef(null);

  // Debounce search filter so typing stays instant without thrashing renders
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchInput.trim().toLowerCase()), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchHistory = useCallback(async () => {
    if (!userToken) {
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
      const res = await fetch(`${API_BASE}/history`, {
        headers: {
          'Authorization': `Bearer ${userToken}`
        },
        signal: controller.signal
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load search history');
      setHistory(Array.isArray(data.history) ? data.history : []);
    } catch (err) {
      if (err.name === 'AbortError') return;
      console.error(err);
      setError(err.message || 'Failed to load search history');
    } finally {
      if (abortControllerRef.current === controller) {
        setLoading(false);
      }
    }
  }, [userToken]);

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
    setHistory(prev => prev.filter(item => item.id !== id));

    try {
      const res = await fetch(`${API_BASE}/history/${id}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${userToken}`
        }
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) throw new Error(data.error || 'Failed to delete entry');
    } catch (err) {
      console.error(err);
      setHistory(previousHistory);
      setError(`Could not remove report: ${err.message}`);
    } finally {
      setDeletingId(null);
    }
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

  const filteredHistory = debouncedQuery
    ? history.filter((item) => {
        const hay = `${item.claim || ''} ${item.verdict?.headline || ''} ${item.verdict?.verdict || ''}`.toLowerCase();
        return hay.includes(debouncedQuery);
      })
    : history;

  return (
    <div className="w-full max-w-6xl mx-auto px-6 py-12 animate-fade-in-up">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-8 gap-4">
        <div>
          <h2 className="font-headline text-4xl text-on-surface mb-2">Clinical History</h2>
          <p className="font-body text-on-surface-variant">Review, analyze, and manage your past medical claims verifications</p>
        </div>
        <div className="flex items-center gap-3 w-full md:w-auto">
          {history.length > 0 && (
            <div className="relative flex-1 md:w-64">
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
          <button
            type="button"
            className="flex items-center gap-2 font-body text-sm text-primary bg-primary/10 hover:bg-primary/20 px-4 py-2 rounded-lg transition-colors border border-primary/20 whitespace-nowrap"
            onClick={fetchHistory}
            title="Refresh history"
          >
            <span className="material-symbols-outlined text-lg">sync</span>
            Sync Database
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-error-container text-on-error-container p-4 rounded-xl mb-8 font-body flex items-center gap-3 border border-error/20">
          <span className="material-symbols-outlined text-error">warning</span>
          <span>{error}</span>
        </div>
      )}

      {history.length === 0 ? (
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
            className="bg-primary-container text-white px-8 py-3 rounded-full font-body font-bold hover:bg-primary-container/90 transition-colors"
            onClick={onNavigateToVerify}
          >
            Verify a Claim Now →
          </button>
        </div>
      ) : filteredHistory.length === 0 ? (
        <div className="bg-surface-container-lowest border border-outline/10 rounded-lg p-10 text-center flex flex-col items-center">
          <p className="font-body text-on-surface-variant mb-4">
            No saved reports match “{searchInput.trim()}”.
          </p>
          <button
            type="button"
            className="font-body text-sm font-semibold text-primary hover:underline"
            onClick={() => setSearchInput('')}
          >
            Clear filter
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredHistory.map((item) => {
            const verdict = item.verdict?.verdict || 'UNVERIFIED';
            const pill = VERDICT_PILLS[verdict] || VERDICT_PILLS.UNVERIFIED;
            const confidence = item.verdict?.confidence ?? item.confidence ?? 0;
            const parsedDate = item.savedAt ? new Date(item.savedAt) : null;
            const savedDateLabel = parsedDate && !Number.isNaN(parsedDate.getTime())
              ? parsedDate.toLocaleDateString()
              : 'Unknown date';

            return (
              <div
                key={item.id}
                className="bg-surface-container-lowest border border-outline/10 rounded-lg p-6 hover:border-primary/40 transition-all duration-300 cursor-pointer flex flex-col justify-between group relative overflow-hidden"
                onClick={() => onSelectReport(item)}
              >
                <div className="absolute top-0 right-0 w-32 h-32 bg-gradient-to-br from-primary/5 to-transparent rounded-bl-full pointer-events-none transition-opacity opacity-0 group-hover:opacity-100"></div>

                <div>
                  <div className="flex justify-between items-center mb-6">
                    <span
                      className="font-body text-xs font-bold tracking-wider px-3 py-1 rounded-full border"
                      style={{ color: pill.color, backgroundColor: pill.bg, borderColor: `${pill.color}40` }}
                    >
                      {pill.label}
                    </span>
                    <span className="font-body text-xs font-semibold" style={{ color: pill.color }}>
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
                  <button
                    type="button"
                    className="text-outline hover:text-error transition-colors p-2 rounded-full hover:bg-error-container/50 disabled:opacity-50"
                    onClick={(e) => handleDelete(e, item.id)}
                    disabled={deletingId === item.id}
                    title="Remove from history"
                    aria-label="Remove from history"
                  >
                    <span className="material-symbols-outlined text-[18px]">delete</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
