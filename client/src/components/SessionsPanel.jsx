import React, { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE, parseJsonSafe } from '../utils/api';
import { formatDate } from '../utils/formatters';

function parseUserAgentLabel(userAgent) {
  if (!userAgent || typeof userAgent !== 'string') {
    return 'Unknown device';
  }

  const ua = userAgent;
  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Firefox\/|FxiOS\//i.test(ua)) browser = 'Firefox';
  else if (/Chrome\/|CriOS\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  else if (/curl/i.test(ua)) browser = 'cURL';
  else if (/Postman/i.test(ua)) browser = 'Postman';

  let os = '';
  if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return os ? `${browser} · ${os}` : browser;
}

function formatLastSeen(value) {
  if (!value) return 'Unknown time';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown time';

  const diffMs = Date.now() - date.getTime();
  const formatted = formatDate(date, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  if (diffMs >= 0 && diffMs < 60 * 1000) return `Active now · ${formatted}`;
  if (diffMs >= 0 && diffMs < 60 * 60 * 1000) {
    const mins = Math.max(1, Math.floor(diffMs / 60000));
    return `${mins}m ago · ${formatted}`;
  }
  if (diffMs >= 0 && diffMs < 24 * 60 * 60 * 1000) {
    const hours = Math.floor(diffMs / 3600000);
    return `${hours}h ago · ${formatted}`;
  }
  return formatted;
}

export default function SessionsPanel({ onCurrentSessionRevoked }) {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [revokingId, setRevokingId] = useState(null);
  const [revokingOthers, setRevokingOthers] = useState(false);
  const abortRef = useRef(null);

  const fetchSessions = useCallback(async () => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/auth/sessions`, {
        credentials: 'include',
        signal: controller.signal,
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load active sessions');
      }
      setSessions(Array.isArray(data.sessions) ? data.sessions : []);
    } catch (err) {
      if (err.name === 'AbortError') return;
      setError(err.message || 'Failed to load active sessions');
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchSessions();
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
    };
  }, [fetchSessions]);

  const handleRevokeSession = async (session) => {
    if (!session?.id || revokingId || revokingOthers) return;

    setError(null);
    setRevokingId(session.id);
    try {
      const res = await fetch(`${API_BASE}/auth/sessions/${encodeURIComponent(session.id)}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to revoke session');
      }
      if (session.isCurrent) {
        setSessions([]);
        onCurrentSessionRevoked?.();
        return;
      }
      setSessions((prev) => prev.filter((item) => item.id !== session.id));
    } catch (err) {
      setError(err.message || 'Could not revoke this session');
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeOthers = async () => {
    if (revokingOthers || revokingId) return;

    setError(null);
    setRevokingOthers(true);
    try {
      const res = await fetch(`${API_BASE}/auth/sessions/revoke-others`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to sign out other devices');
      }
      setSessions((prev) => prev.filter((item) => item.isCurrent));
    } catch (err) {
      setError(err.message || 'Could not sign out other devices');
    } finally {
      setRevokingOthers(false);
    }
  };

  return (
    <section
      id="sessions-panel"
      aria-label="Active devices and sessions"
      className="mb-8 rounded-2xl bg-white/75 dark:bg-white/[0.04] backdrop-blur-md border border-black/[0.08] dark:border-white/[0.08] shadow-[0_4px_24px_rgba(20,30,26,0.04)] dark:shadow-[0_8px_32px_rgba(0,0,0,0.28)] p-5 sm:p-6 animate-fade-in-up"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div>
          <h3 className="font-ui text-sm sm:text-[15px] font-semibold text-on-surface dark:text-white tracking-[-0.01em]">
            Logged-in devices
          </h3>
          <p className="font-body text-xs text-on-surface-variant dark:text-white/60 mt-0.5">
            Review browsers signed into your account and revoke any session you don&apos;t recognize.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {sessions.length > 1 && (
            <button
              type="button"
              onClick={handleRevokeOthers}
              disabled={revokingOthers || Boolean(revokingId)}
              className="px-3.5 py-1.5 rounded-full font-ui text-xs font-semibold bg-error-container text-on-error-container hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
            >
              {revokingOthers ? 'Signing out...' : 'Sign out other devices'}
            </button>
          )}
          <button
            type="button"
            onClick={fetchSessions}
            disabled={loading}
            aria-label="Refresh active sessions"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-ui text-xs font-medium bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.11] text-on-surface dark:text-white border border-black/[0.06] dark:border-white/[0.08] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className={`material-symbols-outlined text-[15px] ${loading ? 'animate-spin' : ''}`}>
              refresh
            </span>
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-xl bg-error-container text-on-error-container border border-error/20 px-4 py-3 font-body text-xs sm:text-sm flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-[18px] text-error shrink-0">warning</span>
            <span className="truncate">{error}</span>
          </div>
          <button
            type="button"
            onClick={fetchSessions}
            className="font-ui text-xs font-semibold underline shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-2.5" aria-busy="true" aria-label="Loading active sessions">
          {[0, 1].map((n) => (
            <div
              key={n}
              className="flex items-center justify-between gap-4 rounded-xl border border-black/[0.05] dark:border-white/[0.06] bg-black/[0.02] dark:bg-white/[0.02] px-4 py-3 animate-pulse"
            >
              <div className="space-y-2 flex-1">
                <div className="h-3.5 w-40 rounded bg-surface-container-highest/70" />
                <div className="h-3 w-56 max-w-full rounded bg-surface-container-highest/45" />
              </div>
              <div className="h-7 w-16 rounded-full bg-surface-container-highest/60 shrink-0" />
            </div>
          ))}
        </div>
      ) : sessions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-black/[0.1] dark:border-white/[0.12] px-4 py-6 text-center font-body text-sm text-on-surface-variant dark:text-white/60">
          No active sessions found.
        </div>
      ) : (
        <ul className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
          {sessions.map((session) => {
            const label = parseUserAgentLabel(session.userAgent);
            const isBusy = revokingId === session.id;
            const lastSeenLabel = formatLastSeen(session.lastSeenAt);

            return (
              <li
                key={session.id}
                className="py-3.5 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-primary/10 dark:bg-primary-fixed/12 text-primary dark:text-primary-fixed flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      {/iOS|Android/i.test(label) ? 'smartphone' : 'devices'}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-ui text-sm font-medium text-on-surface dark:text-white">
                        {label}
                      </span>
                      {session.isCurrent && (
                        <span className="px-2 py-0.5 rounded-full bg-primary/12 dark:bg-primary-fixed/15 border border-primary/25 dark:border-primary-fixed/25 font-ui text-[10px] font-semibold uppercase tracking-wide text-primary dark:text-primary-fixed">
                          This device
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-body text-xs text-on-surface-variant dark:text-white/60">
                      {session.ipAddress && (
                        <>
                          <span className="tabular-nums">{session.ipAddress}</span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span>{lastSeenLabel}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleRevokeSession(session)}
                  disabled={isBusy || revokingOthers || (Boolean(revokingId) && !isBusy)}
                  aria-label={session.isCurrent ? `Revoke current session (${label})` : `Revoke session (${label})`}
                  className="self-start sm:self-center shrink-0 px-3.5 py-1.5 rounded-full font-ui text-xs font-medium border border-black/[0.1] dark:border-white/[0.12] text-on-surface-variant dark:text-white/75 hover:text-error hover:border-error/40 hover:bg-error-container/40 disabled:opacity-45 transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  {isBusy ? 'Revoking...' : 'Revoke'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
