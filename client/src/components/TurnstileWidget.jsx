import React, { useEffect, useRef } from 'react';

const TURNSTILE_SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim();
const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export const isTurnstileEnabled = Boolean(TURNSTILE_SITE_KEY);

let scriptLoadPromise = null;

function loadTurnstileScript() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window unavailable'));
  }
  if (window.turnstile && typeof window.turnstile.render === 'function') {
    return Promise.resolve(window.turnstile);
  }
  if (scriptLoadPromise) {
    return scriptLoadPromise;
  }

  scriptLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-turnstile-loader="true"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.turnstile), { once: true });
      existing.addEventListener('error', () => {
        scriptLoadPromise = null;
        reject(new Error('Failed to load Turnstile script'));
      }, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.dataset.turnstileLoader = 'true';
    script.onload = () => {
      if (window.turnstile && typeof window.turnstile.render === 'function') {
        resolve(window.turnstile);
      } else {
        scriptLoadPromise = null;
        reject(new Error('Turnstile API did not initialize'));
      }
    };
    script.onerror = () => {
      scriptLoadPromise = null;
      reject(new Error('Failed to load Turnstile script'));
    };
    document.head.appendChild(script);
  });

  return scriptLoadPromise;
}

/**
 * Explicit Cloudflare Turnstile widget.
 * Renders null and loads zero external scripts when VITE_TURNSTILE_SITE_KEY is unset.
 */
export default function TurnstileWidget({
  action = 'verify',
  resetKey = 0,
  onToken,
  theme = 'auto',
  className = '',
}) {
  const containerRef = useRef(null);
  const widgetIdRef = useRef(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useEffect(() => {
    if (!isTurnstileEnabled || !containerRef.current) return undefined;

    let cancelled = false;
    onTokenRef.current?.('');

    loadTurnstileScript()
      .then((turnstile) => {
        if (cancelled || !containerRef.current) return;
        containerRef.current.innerHTML = '';
        widgetIdRef.current = turnstile.render(containerRef.current, {
          sitekey: TURNSTILE_SITE_KEY,
          action,
          theme,
          callback: (token) => onTokenRef.current?.(typeof token === 'string' ? token : ''),
          'expired-callback': () => onTokenRef.current?.(''),
          'error-callback': () => onTokenRef.current?.(''),
        });
      })
      .catch(() => {
        if (!cancelled) onTokenRef.current?.('');
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current !== null && window.turnstile && typeof window.turnstile.remove === 'function') {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore unmount cleanup errors
        }
      }
      widgetIdRef.current = null;
    };
  }, [action, theme]);

  useEffect(() => {
    if (!isTurnstileEnabled || resetKey === 0) return;
    onTokenRef.current?.('');
    if (widgetIdRef.current !== null && window.turnstile && typeof window.turnstile.reset === 'function') {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // Ignore reset errors if widget is reloading
      }
    }
  }, [resetKey]);

  if (!isTurnstileEnabled) return null;

  return <div ref={containerRef} className={`flex justify-center ${className}`.trim()} />;
}
