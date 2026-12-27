import React, { useEffect, useRef, useState } from 'react';
import { API_BASE, parseJsonSafe } from '../utils/api';

export default function LoginModal({ isOpen, onClose, onLoginSuccess, theme, onToggleTheme }) {
  const [step, setStep] = useState('email'); // 'email' | 'otp' | 'name'
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [resendTimer, setResendTimer] = useState(0);
  const [isGoogleLoaded, setIsGoogleLoaded] = useState(false);

  const onLoginSuccessRef = useRef(onLoginSuccess);
  onLoginSuccessRef.current = onLoginSuccess;
  const emailInputRef = useRef(null);

  useEffect(() => {
    if (isOpen && step === 'email' && !loading) {
      const frame = requestAnimationFrame(() => emailInputRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
  }, [isOpen, step, loading]);

  useEffect(() => {
    if (resendTimer <= 0) return;
    const timer = setInterval(() => {
      setResendTimer(prev => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendTimer]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !loading) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, loading, onClose]);

  useEffect(() => {
    if (!isOpen) {
      setStep('email');
      setEmail('');
      setOtp('');
      setName('');
      setError(null);
      setNotice(null);
      setLoading(false);
      return;
    }

    const clientIdEnv = import.meta.env.VITE_GOOGLE_CLIENT_ID;
    if (!clientIdEnv) return;

    const scriptId = 'google-gsi-client';
    const existingScript = document.getElementById(scriptId);
    let initTimer = null;

    const handleCredentialCallback = async (response) => {
      setLoading(true);
      setError(null);
      setNotice(null);
      try {
        const res = await fetch(`${API_BASE}/auth/google`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ credential: response.credential })
        });
        const data = await parseJsonSafe(res);
        if (!res.ok) throw new Error(data.error || 'Failed to authenticate with Google');
        onLoginSuccessRef.current(data.user, data.token);
      } catch (err) {
        setError(err.message || 'Google verification failed.');
      } finally {
        setLoading(false);
      }
    };

    const initGoogleSignIn = () => {
      if (!window.google?.accounts?.id) return;
      try {
        window.google.accounts.id.initialize({
          client_id: clientIdEnv,
          callback: handleCredentialCallback,
          auto_select: false
        });
        setIsGoogleLoaded(true);
      } catch (err) {
        console.error('Google initialize error:', err);
      }
    };

    if (!existingScript) {
      const script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = initGoogleSignIn;
      script.onerror = () => {
        script.remove();
        setIsGoogleLoaded(false);
        setError('Unable to load Google Authentication client. Please try again.');
      };
      document.body.appendChild(script);
    } else {
      initTimer = setTimeout(initGoogleSignIn, 150);
    }

    return () => {
      if (initTimer) {
        clearTimeout(initTimer);
      }
    };
  }, [isOpen]);

  // Separate effect to render the google button when the container is available
  useEffect(() => {
    if (isOpen && step === 'email' && !loading && isGoogleLoaded && window.google?.accounts?.id) {
      const renderBtn = () => {
        const container = document.getElementById('modal-google-signin-btn');
        if (container && window.google.accounts.id.renderButton) {
          container.innerHTML = ''; // clear before render
          window.google.accounts.id.renderButton(
            container,
            {
              theme: theme === 'dark' ? 'dark' : 'filled_blue',
              size: 'large',
              width: Math.min(320, Math.max(200, window.innerWidth - 96)),
              text: 'signin_with',
              shape: 'pill'
            }
          );
        }
      };
      // Short delay to ensure DOM is ready after state change
      const t = setTimeout(renderBtn, 50);
      return () => clearTimeout(t);
    }
  }, [isOpen, step, loading, theme, isGoogleLoaded]);

  if (!isOpen) return null;

  const handleRequestOtp = async (e) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail) return;

    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`${API_BASE}/auth/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmedEmail })
      });

      const data = await parseJsonSafe(res);
      if (!res.ok) throw new Error(data.error || 'Failed to generate security code');

      setEmail(trimmedEmail);
      setOtp('');
      setResendTimer(Number(data.expiresInSeconds) > 0 ? Number(data.expiresInSeconds) : 60);
      setStep('otp');
    } catch (err) {
      setError(err.message || 'Verification email failed to send. Check server connection.');
    } finally {
      setLoading(false);
    }
  };

  const handleNameSubmit = async (e) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Please enter your full name.');
      return;
    }

    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`${API_BASE}/auth/verify-otp`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          otp: otp.trim(),
          name: trimmedName
        })
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) throw new Error(data.error || 'Profile setup failed');
      onLoginSuccess(data.user);
    } catch (err) {
      setError(err.message || 'Unable to finish creating your profile. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    const trimmedOtp = otp.trim();
    if (!trimmedOtp) return;

    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`${API_BASE}/auth/verify-otp`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          otp: trimmedOtp,
          ...(name.trim() ? { name: name.trim() } : {})
        })
      });
      const data = await parseJsonSafe(res);
      if (!res.ok && data.code === 'MISSING_NAME') {
        setNotice('Code verified! Enter your name to finish creating your profile.');
        setStep('name');
        return;
      }
      if (!res.ok) throw new Error(data.error || 'Verification failed');
      onLoginSuccess(data.user);
    } catch (err) {
      setError(err.message || 'Verification failed. Please double check the OTP.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendTimer > 0) return;
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`${API_BASE}/auth/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() })
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) throw new Error(data.error || 'Failed to resend code');
      setOtp('');
      setResendTimer(Number(data.expiresInSeconds) > 0 ? Number(data.expiresInSeconds) : 60);
      setNotice('A new verification code has been dispatched to your inbox!');
    } catch (err) {
      setError(err.message || 'Failed to resend email.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-on-background/40 backdrop-blur-sm p-4 animate-fade-in-up" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-modal-title"
        className="bg-surface-container-lowest w-full max-w-md rounded-[32px] border border-outline/10 overflow-hidden flex flex-col relative"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="absolute top-3.5 right-3.5 w-9 h-9 rounded-full flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
          onClick={onClose}
          aria-label="Close modal"
        >
          <span className="material-symbols-outlined text-[20px]">close</span>
        </button>

        <div className="p-6 sm:p-8 pb-4">
          <div className="flex items-center gap-3 mb-2">
            <span className="material-symbols-outlined text-primary text-3xl">verified_user</span>
            <h1 id="login-modal-title" className="font-headline text-3xl text-on-surface font-bold">Sign In</h1>
          </div>
          <p className="font-body text-sm text-on-surface-variant mb-6">Passwordless Secure Clinical Fact-Checking</p>

          {notice && (
            <div className="mb-6 p-4 text-sm font-body rounded-lg flex items-start gap-2 bg-surface-container-high text-primary border border-primary/20">
              <span className="material-symbols-outlined mt-0.5">mark_email_read</span>
              <span>{notice}</span>
            </div>
          )}

          {error && (
            <div className="mb-6 p-4 text-sm font-body rounded-lg flex items-start gap-2 bg-error-container text-on-error-container">
              <span className="material-symbols-outlined mt-0.5">error</span>
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 gap-4">
              <span className="material-symbols-outlined text-primary text-4xl animate-spin">progress_activity</span>
              <span className="font-body text-sm text-on-surface-variant">Verifying secure clinical tunnel...</span>
            </div>
          ) : (
            <>
              {step === 'email' && (
                <form onSubmit={handleRequestOtp} className="flex flex-col gap-4">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="login-email-input" className="font-body text-sm font-bold text-on-surface">Email Address</label>
                    <input
                      ref={emailInputRef}
                      id="login-email-input"
                      type="email"
                      placeholder="e.g. aditya@medverify.org"
                      className="w-full bg-surface-container-lowest border border-outline-variant rounded-lg px-4 py-3 font-body focus:border-primary focus:ring-1 focus:ring-primary outline-none"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </div>
                  <button type="submit" className="bg-primary-container text-white py-3 rounded-full font-body font-medium hover:bg-primary-container/90 transition-colors w-full mt-2">
                    Verify Email & Send OTP ➔
                  </button>
                </form>
              )}

              {step === 'name' && (
                <form onSubmit={handleNameSubmit} className="flex flex-col gap-4">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="login-name-input" className="font-body text-sm font-bold text-on-surface">Full Name</label>
                    <input
                      id="login-name-input"
                      type="text"
                      placeholder="Dr. Rajesh Kumar"
                      className="w-full bg-surface-container-lowest border border-outline-variant rounded-lg px-4 py-3 font-body focus:border-primary focus:ring-1 focus:ring-primary outline-none"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                    />
                  </div>
                  <button type="submit" className="bg-primary-container text-white py-3 rounded-full font-body font-medium hover:bg-primary-container/90 transition-colors w-full mt-2">
                    Complete Profile & Sign In ➔
                  </button>
                  <button
                    type="button"
                    className="text-secondary hover:text-primary transition-colors flex items-center gap-1 self-start font-body text-sm mt-1"
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      setStep('otp');
                    }}
                  >
                    <span className="material-symbols-outlined text-[16px]">arrow_back</span> Back
                  </button>
                </form>
              )}

              {step === 'otp' && (
                <form onSubmit={handleVerifyOtp} className="flex flex-col gap-4">
                  <div className="bg-surface-container-low p-4 rounded-lg font-body text-sm text-on-surface mb-1 border border-outline-variant/30 flex flex-col gap-2">
                    <span>
                      Security code sent to <strong className="text-primary">{email}</strong>. Check spam if you don&apos;t see it.
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 self-start px-2.5 py-0.5 rounded-full text-xs font-semibold tabular-nums border ${
                        resendTimer === 0
                          ? 'bg-error-container text-on-error-container border-error/25'
                          : resendTimer <= 15
                            ? 'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/30'
                            : 'bg-primary/10 text-primary dark:text-primary-fixed border-primary/20'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[13px]">timer</span>
                      {resendTimer > 0 ? `Expires in ${resendTimer}s` : 'Code expired — resend to continue'}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="login-otp-input" className="font-body text-sm font-bold text-on-surface">6-Digit Security Code</label>
                    <input
                      id="login-otp-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength="6"
                      placeholder="••••••"
                      className="w-full bg-surface-container-lowest border border-outline-variant rounded-lg px-4 py-3 font-body tracking-[0.5em] text-center text-lg focus:border-primary focus:ring-1 focus:ring-primary outline-none disabled:opacity-50"
                      value={otp}
                      onChange={(e) => setOtp(e.target.value)}
                      disabled={resendTimer === 0}
                      required
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={resendTimer === 0}
                    className="bg-primary-container text-white py-3 rounded-full font-body font-medium hover:bg-primary-container/90 transition-colors w-full mt-2 flex items-center justify-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    Confirm Access Code <span className="material-symbols-outlined text-sm">login</span>
                  </button>

                  <div className="flex justify-between items-center mt-2 font-body text-sm">
                    <button
                      type="button"
                      className="text-secondary hover:text-primary transition-colors flex items-center gap-1"
                      onClick={() => {
                        setError(null);
                        setNotice(null);
                        setStep('email');
                      }}
                    >
                      <span className="material-symbols-outlined text-[16px]">arrow_back</span> Back
                    </button>
                    <button
                      type="button"
                      className={`transition-colors font-semibold ${resendTimer > 0 ? 'text-secondary/50 cursor-not-allowed' : 'text-primary hover:underline'}`}
                      onClick={handleResendOtp}
                      disabled={resendTimer > 0}
                    >
                      {resendTimer > 0 ? `Resend Code (${resendTimer}s)` : 'Resend Code'}
                    </button>
                  </div>
                </form>
              )}

              {step === 'email' && import.meta.env.VITE_GOOGLE_CLIENT_ID && (
                <>
                  <div className="flex items-center my-6">
                    <div className="flex-1 border-t border-outline-variant/60"></div>
                    <div className="px-4 text-xs font-body text-secondary uppercase tracking-wider">or securely continue with</div>
                    <div className="flex-1 border-t border-outline-variant/60"></div>
                  </div>
                  <div className="flex justify-center w-full min-h-[44px]">
                    <div id="modal-google-signin-btn" className="flex justify-center" />
                  </div>
                </>
              )}
            </>
          )}
        </div>
        <div className="bg-surface-container-low p-4 text-center font-body text-xs text-secondary border-t border-outline-variant/60 flex items-center justify-center gap-2">
          <span className="material-symbols-outlined text-[14px]">lock</span> HIPAA secured. Zero data retention policies active.
        </div>
      </div>
    </div>
  );
}
