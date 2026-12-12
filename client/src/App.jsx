import React, { useState, useEffect, useRef } from 'react';
import { Routes, Route, Link, useNavigate, useLocation } from 'react-router-dom';
import Header from './components/Header';
import ClaimInput from './components/ClaimInput';
import ImageUpload from './components/ImageUpload';
import ResultCard from './components/ResultCard';
import LoadingSpinner from './components/LoadingSpinner';
import LoginModal from './components/LoginModal';
import Dashboard from './components/Dashboard';
import GenericFinder from './components/GenericFinder';
import Contact from './components/Contact';
import About from './components/About';
import Footer from './components/Footer';
import { API_BASE, parseJsonSafe } from './utils/api';

export default function App() {
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem('medverify_theme') || 'light';
  });

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('medverify_theme', theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prev => prev === 'dark' ? 'light' : 'dark');
  };

  const [activeTab, setActiveTab] = useState('text'); // 'text' | 'image'
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [hasImage, setHasImage] = useState(false);
  const [submittedClaim, setSubmittedClaim] = useState('');

  const navigate = useNavigate();
  const location = useLocation();

  // Authentication and view states
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [isSaved, setIsSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);

  const scrollTimerRef = useRef(null);

  const scheduleScrollTop = () => {
    if (scrollTimerRef.current) {
      clearTimeout(scrollTimerRef.current);
    }
    scrollTimerRef.current = setTimeout(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      scrollTimerRef.current = null;
    }, 50);
  };

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);

  // Load session from localStorage on mount & validate with /auth/me
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(window.location.search);
    const promptLogin = params.get('promptLogin');

    const savedUser = localStorage.getItem('medverify_user');
    const savedToken = localStorage.getItem('medverify_token');

    let isUserLoggedIn = false;

    if (savedUser && savedToken) {
      try {
        const parsedUser = JSON.parse(savedUser);
        setUser(parsedUser);
        setToken(savedToken);
        isUserLoggedIn = true;

        fetch(`${API_BASE}/auth/me`, {
          headers: { 'Authorization': `Bearer ${savedToken}` },
          signal: controller.signal
        })
          .then(async (res) => {
            const data = await parseJsonSafe(res);
            if (!res.ok) {
              if (res.status === 401 || res.status === 404) {
                setUser(null);
                setToken(null);
                localStorage.removeItem('medverify_user');
                localStorage.removeItem('medverify_token');
                if (location.pathname === '/history') {
                  setIsLoginModalOpen(true);
                }
              }
              throw new Error(data.error || `Failed to sync profile (${res.status})`);
            }
            if (data.success && data.user) {
              setUser(data.user);
              localStorage.setItem('medverify_user', JSON.stringify(data.user));
            }
          })
          .catch((err) => {
            if (err.name !== 'AbortError') {
              console.error('Failed to sync profile:', err);
            }
          });
      } catch (e) {
        localStorage.removeItem('medverify_user');
        localStorage.removeItem('medverify_token');
        setUser(null);
        setToken(null);
      }
    }

    if (promptLogin === 'true' || (location.pathname === '/history' && !isUserLoggedIn)) {
      setIsLoginModalOpen(true);
      const newUrl = window.location.pathname;
      window.history.replaceState({ path: newUrl }, '', newUrl);
    }

    return () => {
      controller.abort();
    };
  }, []);

  const handleLoginSuccess = async (userData, sessionToken) => {
    setUser(userData);
    setToken(sessionToken);
    localStorage.setItem('medverify_user', JSON.stringify(userData));
    localStorage.setItem('medverify_token', sessionToken);
    setIsLoginModalOpen(false);

    if (result && !isSaved) {
      await autoSaveReport(result, sessionToken);
    }
  };

  const handleLogout = () => {
    if (scrollTimerRef.current) {
      clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
    setUser(null);
    setToken(null);
    setResult(null);
    setIsSaved(false);
    setIsSaving(false);
    localStorage.removeItem('medverify_user');
    localStorage.removeItem('medverify_token');
    navigate('/');
  };

  const autoSaveReport = async (reportData, sessionToken) => {
    setIsSaving(true);
    try {
      const res = await fetch(`${API_BASE}/history`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${sessionToken}`
        },
        body: JSON.stringify({ report: reportData })
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) {
        throw new Error(data.error || `Failed to save report (${res.status})`);
      }

      setIsSaved(true);
      if (data.report) {
        setResult(prev => prev ? {
          ...prev,
          id: data.report.id,
          savedAt: data.report.savedAt
        } : prev);
      }
      if (data.newTotalPoints !== undefined) {
        setUser(prev => {
          if (!prev) return prev;
          const updatedUser = { ...prev, points: data.newTotalPoints };
          localStorage.setItem('medverify_user', JSON.stringify(updatedUser));
          return updatedUser;
        });
      }
    } catch (err) {
      console.error('Failed to auto-save report to history:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSave = async () => {
    if (!token || !result || isSaved || isSaving) return;
    await autoSaveReport(result, token);
  };

  const handleVerify = async (payload) => {
    setIsLoading(true);
    setError(null);
    setResult(null);
    setIsSaved(false);

    const isFormData = payload instanceof FormData;
    setHasImage(isFormData);
    const extractedClaim = isFormData
      ? (typeof payload.get('claim') === 'string' ? payload.get('claim').trim() : '')
      : (typeof payload?.claim === 'string' ? payload.claim.trim() : '');
    setSubmittedClaim(extractedClaim);

    try {
      const response = await fetch(`${API_BASE}/verify`, {
        method: 'POST',
        body: isFormData ? payload : JSON.stringify(payload),
        headers: isFormData ? {} : { 'Content-Type': 'application/json' }
      });

      const data = await parseJsonSafe(response);

      if (!response.ok) {
        throw new Error(data.error || `Server error: ${response.status}`);
      }

      setResult(data);

      if (token) {
        await autoSaveReport(data, token);
      }

      scheduleScrollTop();
    } catch (err) {
      setError(err.message || 'Something went wrong. Please check that the server is running.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleReset = () => {
    if (scrollTimerRef.current) {
      clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
    setResult(null);
    setError(null);
    setIsSaved(false);
    setIsSaving(false);
    setIsLoading(false);
    setSubmittedClaim('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectReport = (report) => {
    setResult(report);
    setIsSaved(true);
    navigate('/');
    scheduleScrollTop();
  };

  const handleNavigateToVerify = () => {
    setResult(null);
    setIsSaved(false);
    navigate('/');
  };

  return (
    <div className="font-body bg-background text-on-background min-h-screen flex flex-col antialiased selection:bg-primary-container selection:text-on-primary-container relative overflow-x-hidden">
      {/* Main app content with elevated z-index */}
      <div className="relative z-10 flex flex-col flex-grow">
        <Header
          user={user}
          onLogout={handleLogout}
          showHero={location.pathname === '/' && !result && !isLoading}
          theme={theme}
          onToggleTheme={toggleTheme}
          onSignInClick={() => setIsLoginModalOpen(true)}
        />

        <main className="flex-grow pt-20 flex flex-col items-center">
          <Routes>
            <Route path="/history" element={
              token ? (
                <Dashboard
                  userToken={token}
                  onSelectReport={handleSelectReport}
                  onNavigateToVerify={handleNavigateToVerify}
                />
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center font-body text-xl min-h-[50vh] gap-4 px-6 text-center">
                  <span className="material-symbols-outlined text-6xl text-primary">lock</span>
                  <p>Please sign in to view your archive.</p>
                  <button
                    type="button"
                    onClick={() => setIsLoginModalOpen(true)}
                    className="bg-primary-container text-white px-6 py-2.5 rounded-full font-body text-sm font-semibold hover:bg-primary-container/90 transition-colors"
                  >
                    Sign In
                  </button>
                </div>
              )
            } />

            <Route path="/trumeds" element={<GenericFinder theme={theme} />} />
            <Route path="/about" element={<About />} />
            <Route path="/contact" element={<Contact user={user} />} />

            <Route path="/" element={
              <>
                {/* Landing / Hero view (hidden when verifying or showing results) */}
                {!result && !isLoading && (
                  <section className="relative w-full min-h-[90vh] flex flex-col items-center justify-center px-6 overflow-hidden">
                    {/* Atmospheric background elements */}
                    <div className="absolute inset-0 pointer-events-none overflow-hidden">
                      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-primary-container/20 rounded-full blur-3xl mix-blend-multiply opacity-50"></div>
                      <div className="absolute bottom-1/4 right-1/4 w-[30rem] h-[30rem] bg-secondary-container/30 rounded-full blur-3xl mix-blend-multiply opacity-50"></div>
                    </div>

                    <div className="relative z-10 max-w-4xl mx-auto text-center animate-fade-in-up">
                      <h1 className="font-headline text-4xl sm:text-6xl md:text-8xl font-normal leading-[1.1] tracking-tight mb-6 drop-shadow-sm animate-fade-in-up text-on-surface text-center">
                        <span className="text-gradient-primary inline-block" style={{ backgroundSize: '200% auto', animation: 'shimmer 4s linear infinite' }}>Truth in Medicine,</span><br />
                        <span className="italic text-primary inline-block mt-2" style={{ textShadow: '0 0 20px rgba(0, 107, 88, 0.25)' }}>Beautifully Verified.</span>
                      </h1>
                      <p className="font-body text-lg md:text-2xl text-on-surface-variant mb-16 max-w-2xl mx-auto font-light leading-relaxed">
                        Cut through the noise. Paste any medical claim below to instantly check its validity against the world's most authoritative healthcare databases.
                      </p>

                      {/* Verification Input Container */}
                      <div className="w-full max-w-4xl mx-auto relative group">
                        <div className="relative bg-surface-container-lowest rounded-3xl flex flex-col border border-outline/10 p-4 md:p-6 transform transition-transform shadow-sm hover:shadow-md">

                          {/* Tabs */}
                          <div className="flex gap-6 px-2 md:px-4 py-2 border-b border-outline-variant/30 mb-4">
                            <button
                              type="button"
                              onClick={() => setActiveTab('text')}
                              className={`px-4 py-1 font-body text-sm rounded-full transition-colors ${activeTab === 'text' ? 'bg-primary/10 text-primary font-bold' : 'text-on-surface-variant hover:bg-surface-variant/50'}`}
                            >
                              Type a Claim
                            </button>
                            <button
                              type="button"
                              onClick={() => setActiveTab('image')}
                              className={`px-4 py-1 font-body text-sm rounded-full transition-colors ${activeTab === 'image' ? 'bg-primary/10 text-primary font-bold' : 'text-on-surface-variant hover:bg-surface-variant/50'}`}
                            >
                              Upload Screenshot
                            </button>
                          </div>

                          {/* Input forms */}
                          {activeTab === 'text' ? (
                            <ClaimInput onVerify={handleVerify} isLoading={isLoading} />
                          ) : (
                            <ImageUpload onVerify={handleVerify} isLoading={isLoading} />
                          )}
                        </div>
                      </div>

                      {error && (
                        <div className="mt-6 bg-error-container text-on-error-container px-6 py-4 rounded-xl max-w-2xl mx-auto text-left border border-error/20 flex items-start gap-4">
                          <span className="material-symbols-outlined text-error mt-0.5">error</span>
                          <div>
                            <p className="font-bold">{error}</p>
                            {import.meta.env.DEV && (
                              <p className="text-sm mt-1 opacity-80">💡 Make sure the backend server is running: `node server/index.js`</p>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {/* Main Content Areas */}
                {(result || isLoading) && (
                  <div className="w-full max-w-6xl mx-auto px-6 py-8 flex flex-col items-center min-h-[50vh]">
                    {/* Result View */}
                    {result && (
                      <div className="w-full animate-fade-in-up">
                        <ResultCard
                          result={result}
                          onReset={handleReset}
                          onSave={handleSave}
                          isSaved={isSaved}
                          isSaving={isSaving}
                          isAuthenticated={!!token}
                          onSignInRequired={() => setIsLoginModalOpen(true)}
                        />
                      </div>
                    )}

                    {/* Loading View */}
                    {isLoading && (
                      <div className="w-full py-2 sm:py-4">
                        <LoadingSpinner hasImage={hasImage} claimText={submittedClaim} />
                      </div>
                    )}
                  </div>
                )}
              </>
            } />

            <Route path="*" element={
              <div className="w-full max-w-2xl mx-auto px-6 py-24 text-center flex flex-col items-center justify-center min-h-[60vh] animate-fade-in-up">
                <span className="material-symbols-outlined text-6xl text-primary mb-4">explore_off</span>
                <h1 className="font-headline text-4xl text-on-surface mb-3">Page Not Found</h1>
                <p className="font-body text-on-surface-variant mb-8 max-w-md">
                  The clinical resource or route you requested does not exist.
                </p>
                <Link
                  to="/"
                  className="bg-primary-container text-white px-8 py-3 rounded-full font-body font-semibold hover:bg-primary-container/90 transition-colors"
                >
                  Return to Claim Verification
                </Link>
              </div>
            } />
          </Routes>
        </main>

        {!isLoading && <Footer />}
      </div> {/* End of z-10 container */}

      <LoginModal
        isOpen={isLoginModalOpen}
        onClose={() => setIsLoginModalOpen(false)}
        onLoginSuccess={handleLoginSuccess}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    </div>
  );
}
