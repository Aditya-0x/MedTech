import React, { useState, useEffect, useRef } from 'react';
import { Routes, Route, Link, useNavigate, useLocation } from 'react-router-dom';
import Sidebar from './components/Sidebar';
import ClaimInput from './components/ClaimInput';
import ResultCard from './components/ResultCard';
import { DockedPromptShell, InlineThinkingLine, UserPromptBubble } from './components/ConversationTurn';
import LoginModal from './components/LoginModal';
import Dashboard from './components/Dashboard';
import GenericFinder from './components/GenericFinder';
import Contact from './components/Contact';
import About from './components/About';
import Footer from './components/Footer';
import { API_BASE, parseJsonSafe } from './utils/api';

const SAMPLE_EXPLORE_CLAIMS = [
  'Regular aerobic exercise helps reduce blood pressure',
  'Metformin is a first-line treatment for type 2 diabetes',
  'Vitamin C cures the common cold immediately',
  'Daily aspirin therapy has bleeding risks alongside cardiovascular benefit',
];

const ROUTE_TITLES = {
  '/': 'MedVerify',
  '/trumeds': 'TruMeds · MedVerify',
  '/history': 'Archive · MedVerify',
  '/about': 'About · MedVerify',
  '/contact': 'Contact · MedVerify',
};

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
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', theme === 'dark' ? '#141312' : '#fef8f5');
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const [turns, setTurns] = useState([]);
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [exploreIndex, setExploreIndex] = useState(-1);
  const [suggestedClaim, setSuggestedClaim] = useState('');
  const [truMedsStage, setTruMedsStage] = useState('hero');
  const [truMedsResetKey, setTruMedsResetKey] = useState(0);

  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    document.title = ROUTE_TITLES[location.pathname] || 'Not Found · MedVerify';
  }, [location.pathname]);

  // Authentication and login modal states
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);

  const verifyAbortRef = useRef(null);
  const scrollTimerRef = useRef(null);

  const isAnyClaimLoading = turns.some((t) => t.isLoading);

  const scheduleScrollToBottom = () => {
    if (scrollTimerRef.current) {
      clearTimeout(scrollTimerRef.current);
    }
    scrollTimerRef.current = setTimeout(() => {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
      scrollTimerRef.current = null;
    }, 50);
  };

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      if (verifyAbortRef.current) verifyAbortRef.current.abort();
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
          headers: { Authorization: `Bearer ${savedToken}` },
          signal: controller.signal,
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
      } catch {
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

  const autoSaveTurnReport = async (turnId, reportData, sessionToken) => {
    setTurns((prev) =>
      prev.map((t) => (t.id === turnId ? { ...t, isSaving: true } : t))
    );
    try {
      const res = await fetch(`${API_BASE}/history`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ report: reportData }),
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) {
        throw new Error(data.error || `Failed to save report (${res.status})`);
      }

      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                isSaved: true,
                isSaving: false,
                result: data.report
                  ? { ...t.result, id: data.report.id, savedAt: data.report.savedAt }
                  : t.result,
              }
            : t
        )
      );

      if (data.newTotalPoints !== undefined) {
        setUser((prev) => {
          if (!prev) return prev;
          const updatedUser = { ...prev, points: data.newTotalPoints };
          localStorage.setItem('medverify_user', JSON.stringify(updatedUser));
          return updatedUser;
        });
      }
    } catch (err) {
      console.error('Failed to auto-save report to history:', err);
      setTurns((prev) =>
        prev.map((t) => (t.id === turnId ? { ...t, isSaving: false } : t))
      );
    }
  };

  const handleLoginSuccess = async (userData, sessionToken) => {
    setUser(userData);
    setToken(sessionToken);
    localStorage.setItem('medverify_user', JSON.stringify(userData));
    localStorage.setItem('medverify_token', sessionToken);
    setIsLoginModalOpen(false);

    const latestUnsaved = [...turns].reverse().find((t) => t.result && !t.isSaved);
    if (latestUnsaved) {
      await autoSaveTurnReport(latestUnsaved.id, latestUnsaved.result, sessionToken);
    }
  };

  const handleLogout = () => {
    if (scrollTimerRef.current) {
      clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
    if (verifyAbortRef.current) {
      verifyAbortRef.current.abort();
    }
    setUser(null);
    setToken(null);
    setTurns([]);
    localStorage.removeItem('medverify_user');
    localStorage.removeItem('medverify_token');
    navigate('/');
  };

  const handleStopVerify = () => {
    if (verifyAbortRef.current) {
      verifyAbortRef.current.abort();
    }
  };

  const handleVerifySubmit = async ({ text, file, previewUrl }) => {
    if (!file && !text) return;

    if (verifyAbortRef.current) {
      verifyAbortRef.current.abort();
    }
    const controller = new AbortController();
    verifyAbortRef.current = controller;

    const turnId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setSuggestedClaim('');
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
        isSaved: false,
        isSaving: false,
      },
    ]);

    scheduleScrollToBottom();

    const isFileUpload = Boolean(file);
    let bodyPayload;
    let headers = {};

    if (isFileUpload) {
      const formData = new FormData();
      formData.append('image', file);
      if (text) formData.append('claim', text);
      bodyPayload = formData;
    } else {
      bodyPayload = JSON.stringify({ claim: text });
      headers = { 'Content-Type': 'application/json' };
    }

    try {
      const response = await fetch(`${API_BASE}/verify`, {
        method: 'POST',
        body: bodyPayload,
        headers,
        signal: controller.signal,
      });

      const data = await parseJsonSafe(response);
      if (!response.ok) {
        throw new Error(data.error || `Server error: ${response.status}`);
      }

      setTurns((prev) =>
        prev.map((t) => (t.id === turnId ? { ...t, isLoading: false, result: data } : t))
      );

      if (token) {
        await autoSaveTurnReport(turnId, data, token);
      }
    } catch (err) {
      const msg =
        err.name === 'AbortError'
          ? 'Verification stopped.'
          : err.message || 'Something went wrong. Please check that the server is running.';
      setTurns((prev) =>
        prev.map((t) => (t.id === turnId ? { ...t, isLoading: false, error: msg } : t))
      );
    }
  };

  const handleEditPrompt = (promptText) => {
    setSuggestedClaim('');
    requestAnimationFrame(() => setSuggestedClaim(promptText));
  };

  const handleSelectReport = (report) => {
    setTurns([
      {
        id: report.id || `${Date.now()}`,
        query: report.claim,
        hasImage: Boolean(report.ocrExtracted),
        imagePreview: null,
        isLoading: false,
        error: null,
        result: report,
        isSaved: true,
        isSaving: false,
      },
    ]);
    navigate('/');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleNavigateToVerify = () => {
    if (verifyAbortRef.current) {
      verifyAbortRef.current.abort();
    }
    setTurns([]);
    setSuggestedClaim('');
    navigate('/');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleExploreSample = () => {
    const nextIdx = (exploreIndex + 1) % SAMPLE_EXPLORE_CLAIMS.length;
    setExploreIndex(nextIdx);
    setSuggestedClaim(SAMPLE_EXPLORE_CLAIMS[nextIdx]);
  };

  const isClaimsRoute = location.pathname === '/';
  const isTruMedsRoute = location.pathname === '/trumeds';
  const isClaimsHero = isClaimsRoute && turns.length === 0;
  const isClaimsThread = isClaimsRoute && turns.length > 0;
  const isTruMedsHero = isTruMedsRoute && truMedsStage === 'hero';
  const isTruMedsThread = isTruMedsRoute && truMedsStage === 'thread';
  const isLandingHero = isClaimsHero || isTruMedsHero;
  const isInfoPage = location.pathname === '/about' || location.pathname === '/contact';
  const hasDockedBar = isClaimsThread || isTruMedsThread;

  return (
    <div
      className="font-body bg-background text-on-background min-h-screen flex flex-col antialiased selection:bg-primary-container selection:text-on-primary-container relative overflow-x-hidden"
    >
      {/* Atmospheric radial backdrop on idle heroes and info pages */}
      {(isLandingHero || isInfoPage) && (
        <div
          aria-hidden="true"
          className="fixed inset-0 pointer-events-none z-0 transition-opacity duration-500"
          style={{
            background:
              theme === 'dark'
                ? 'radial-gradient(ellipse 75% 65% at 50% 45%, rgba(0, 107, 88, 0.26) 0%, rgba(16, 30, 26, 0.35) 52%, transparent 100%)'
                : 'radial-gradient(ellipse 75% 65% at 50% 45%, rgba(80, 220, 188, 0.18) 0%, rgba(237, 220, 211, 0.24) 55%, transparent 100%)',
          }}
        />
      )}

      <Sidebar
        user={user}
        token={token}
        theme={theme}
        onToggleTheme={toggleTheme}
        onSignInClick={() => setIsLoginModalOpen(true)}
        onLogout={handleLogout}
        onNewCheck={handleNavigateToVerify}
        onNewTruMeds={() => setTruMedsResetKey((k) => k + 1)}
        onSelectReport={handleSelectReport}
        isExpanded={sidebarExpanded}
        onToggleExpand={() => setSidebarExpanded((prev) => !prev)}
      />

      {/* Main content shell shifted cleanly by desktop sidebar width */}
      <div
        className={`relative z-10 flex flex-col flex-grow transition-[padding] duration-300 ease-out ${
          sidebarExpanded ? 'md:pl-64' : 'md:pl-[68px]'
        }`}
      >
        <main
          className={`flex-grow flex flex-col items-center ${
            isLandingHero || hasDockedBar || isInfoPage ? 'pt-16 md:pt-0' : 'pt-20 md:pt-14'
          }`}
        >
          <div key={location.pathname} className="w-full flex-grow flex flex-col items-center animate-page-enter">
          <Routes>
            <Route
              path="/history"
              element={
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
              }
            />

            <Route
              path="/trumeds"
              element={
                <GenericFinder
                  theme={theme}
                  sidebarExpanded={sidebarExpanded}
                  resetSignal={truMedsResetKey}
                  onStageChange={setTruMedsStage}
                />
              }
            />
            <Route path="/about" element={<About theme={theme} />} />
            <Route path="/contact" element={<Contact user={user} theme={theme} />} />

            <Route
              path="/"
              element={
                turns.length === 0 ? (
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
                        MedVerify is ready
                      </h1>
                      <p className="font-body text-sm sm:text-base text-on-surface-variant mb-3.5 max-w-xl">
                        Verify health claims or prescriptions against trusted clinical evidence.
                      </p>

                      <button
                        type="button"
                        id="explore-example-btn"
                        onClick={handleExploreSample}
                        className="mb-3.5 px-5 py-1.5 rounded-full bg-surface-container-high/80 hover:bg-surface-container-highest border border-outline-variant/35 font-body text-xs font-medium text-on-surface transition-colors cursor-pointer"
                      >
                        Explore
                      </button>

                      <ClaimInput
                        onSubmitPayload={handleVerifySubmit}
                        isLoading={isAnyClaimLoading}
                        suggestedClaim={suggestedClaim}
                      />

                      <div className="mt-4 flex items-center justify-center gap-2" role="group" aria-label="Workspace mode">
                        <span className="px-4 py-1.5 rounded-full bg-surface-container-high border border-outline-variant/35 font-body text-xs font-semibold text-on-surface">
                          Claims
                        </span>
                        <button
                          type="button"
                          onClick={() => navigate('/trumeds')}
                          className="px-4 py-1.5 rounded-full font-body text-xs font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high/60 transition-colors cursor-pointer"
                        >
                          TruMeds
                        </button>
                      </div>
                    </div>
                  </section>
                ) : (
                  <>
                    {/* Gemini-Style Thread Canvas */}
                    <div className="w-full max-w-3xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6 pb-40 flex flex-col gap-8">
                      {turns.map((turn) => (
                        <div key={turn.id} className="w-full flex flex-col gap-6">
                          <UserPromptBubble
                            text={turn.query}
                            imagePreview={turn.imagePreview}
                            fallbackLabel="Uploaded medical screenshot"
                            onEdit={handleEditPrompt}
                          />

                          {turn.isLoading && (
                            <InlineThinkingLine mode="claim" hasImage={turn.hasImage} />
                          )}

                          {!turn.isLoading && turn.error && (
                            <p className="font-ui text-sm text-rose-600 dark:text-rose-300 py-1">
                              {turn.error}
                            </p>
                          )}

                          {!turn.isLoading && turn.result && (
                            <ResultCard
                              result={turn.result}
                              isAuthenticated={Boolean(token)}
                              isSaved={turn.isSaved}
                              isSaving={turn.isSaving}
                              onSave={() => {
                                if (token && turn.result && !turn.isSaved && !turn.isSaving) {
                                  autoSaveTurnReport(turn.id, turn.result, token);
                                }
                              }}
                              onSignInRequired={() => setIsLoginModalOpen(true)}
                            />
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Persistent Bottom Docked Ask MedVerify Bar */}
                    <DockedPromptShell
                      sidebarExpanded={sidebarExpanded}
                      disclaimer="MedVerify verifies public clinical sources · Educational guidance only."
                    >
                      <ClaimInput
                        docked
                        onSubmitPayload={handleVerifySubmit}
                        onStop={handleStopVerify}
                        isLoading={isAnyClaimLoading}
                        suggestedClaim={suggestedClaim}
                        placeholder="Ask another health claim or upload a screenshot..."
                        ctaLabel="Verify"
                      />
                    </DockedPromptShell>
                  </>
                )
              }
            />

            <Route
              path="*"
              element={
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
              }
            />
          </Routes>
          </div>
        </main>

        {!hasDockedBar && <Footer minimal={isLandingHero || isInfoPage} />}
      </div>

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
