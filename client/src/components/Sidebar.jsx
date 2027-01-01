import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { API_BASE, parseJsonSafe } from '../utils/api';
import {
  AboutIcon,
  ArchiveIcon,
  BrandVerifyIcon,
  ClaimsIcon,
  CollapsePanelIcon,
  ContactIcon,
  LockMinimalIcon,
  ThemeIcon,
  TruMedsIcon,
  UserNodeIcon,
} from './SidebarIcons';
import Tooltip from './Tooltip';

const NAV_ITEMS = [
  { id: 'claims', path: '/', Icon: ClaimsIcon, label: 'Verify Claims', shortLabel: 'Claims' },
  { id: 'trumeds', path: '/trumeds', Icon: TruMedsIcon, label: 'TruMeds', shortLabel: 'TruMeds' },
  { id: 'archive', path: '/history', Icon: ArchiveIcon, label: 'Archive', shortLabel: 'Archive', requiresAuth: true },
  { id: 'about', path: '/about', Icon: AboutIcon, label: 'About', shortLabel: 'About' },
  { id: 'contact', path: '/contact', Icon: ContactIcon, label: 'Contact', shortLabel: 'Contact' },
];

export default function Sidebar({
  user,
  isAuthenticated,
  theme,
  onToggleTheme,
  onSignInClick,
  onLogout,
  onNewCheck,
  onNewTruMeds,
  onSelectReport,
  isExpanded,
  onToggleExpand,
  onOpenCommandPalette,
  onEditProfile,
  historyRefreshKey = 0,
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [recentReports, setRecentReports] = useState([]);
  const location = useLocation();
  const navigate = useNavigate();
  const path = location.pathname;

  // Close mobile drawer on route navigation or Escape key
  useEffect(() => {
    setMobileOpen(false);
  }, [path]);

  useEffect(() => {
    if (!mobileOpen) return;
    const handleKey = (e) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [mobileOpen]);

  // Fetch recent history entries when signed in so the expanded drawer displays quick links
  useEffect(() => {
    if (!isAuthenticated) {
      setRecentReports([]);
      return;
    }

    const controller = new AbortController();
    fetch(`${API_BASE}/history?page=1&limit=4`, {
      credentials: 'include',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = await parseJsonSafe(res);
        if (Array.isArray(data.history)) {
          setRecentReports(data.history.slice(0, 4));
        }
      })
      .catch(() => {});

    return () => controller.abort();
  }, [isAuthenticated, historyRefreshKey]);

  const handleNavClick = (item) => {
    setMobileOpen(false);
    if (item.id === 'claims' && onNewCheck) {
      onNewCheck();
    } else if (item.id === 'trumeds' && onNewTruMeds) {
      onNewTruMeds();
    }
  };

  const renderNavItem = (item, expanded) => {
    const isActive = path === item.path;
    const { Icon } = item;

    const baseClasses = `group relative flex items-center transition-all duration-200 cursor-pointer font-ui select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 ${
      expanded
        ? 'gap-3 px-3 py-2.5 w-full rounded-xl text-[13.5px] tracking-[-0.015em]'
        : 'w-10 h-10 justify-center mx-auto rounded-xl'
    } ${
      isActive
        ? 'bg-white/95 dark:bg-white/[0.09] text-on-surface dark:text-white font-semibold border border-black/[0.07] dark:border-white/[0.11] shadow-[0_2px_10px_rgba(0,107,88,0.08)] dark:shadow-[0_4px_16px_rgba(0,0,0,0.32)]'
        : 'text-on-surface-variant/75 dark:text-white/65 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.05] border border-transparent font-medium'
    }`;

    const content = (
      <>
        {expanded && isActive && (
          <span
            aria-hidden="true"
            className="w-[3px] h-4 rounded-full bg-primary dark:bg-primary-fixed shrink-0 -ml-1"
          />
        )}
        <span
          className={`shrink-0 transition-transform duration-200 group-hover:scale-105 ${
            isActive ? 'text-primary dark:text-primary-fixed' : ''
          }`}
        >
          <Icon active={isActive} className="w-[19px] h-[19px]" />
        </span>
        {expanded && (
          <span className="truncate flex-1 text-left leading-none">{item.label}</span>
        )}
        {expanded && item.requiresAuth && !user && (
          <span className="text-on-surface-variant/45 dark:text-white/35 shrink-0">
            <LockMinimalIcon className="w-3.5 h-3.5" />
          </span>
        )}
      </>
    );

    if (item.requiresAuth && !user) {
      const btn = (
        <button
          key={expanded ? item.id : undefined}
          type="button"
          onClick={() => {
            setMobileOpen(false);
            onSignInClick();
          }}
          aria-label={item.label}
          className={baseClasses}
        >
          {content}
        </button>
      );

      if (!expanded) {
        return (
          <div key={item.id} className="flex justify-center">
            <Tooltip content={`${item.shortLabel} (Sign In)`} position="right">
              {btn}
            </Tooltip>
          </div>
        );
      }
      return btn;
    }

    const link = (
      <Link
        key={expanded ? item.id : undefined}
        to={item.path}
        onClick={() => handleNavClick(item)}
        aria-label={item.label}
        className={baseClasses}
      >
        {content}
      </Link>
    );

    if (!expanded) {
      return (
        <div key={item.id} className="flex justify-center">
          <Tooltip content={item.shortLabel} position="right">
            {link}
          </Tooltip>
        </div>
      );
    }
    return link;
  };

  const renderSidebarBody = (expanded, isMobile = false) => (
    <div className="flex flex-col h-full py-4 px-3 select-none font-ui">
      {/* Top Bar: Tick Verified Mark expands when collapsed; right button ONLY collapses when expanded */}
      <div
        className={`flex items-center mb-6 ${
          expanded ? 'justify-between px-1' : 'justify-center'
        }`}
      >
        {!expanded && !isMobile ? (
          <Tooltip content="Expand sidebar" position="right">
            <button
              type="button"
              id="expand-sidebar-btn"
              onClick={() => {
                if (!isExpanded) onToggleExpand();
              }}
              aria-label="Expand sidebar"
              aria-expanded={false}
              className="w-10 h-10 rounded-2xl bg-gradient-to-br from-primary/15 via-primary/8 to-primary-fixed/20 dark:from-primary-fixed/15 dark:via-primary/10 dark:to-transparent border border-primary/25 dark:border-primary-fixed/25 text-primary dark:text-primary-fixed flex items-center justify-center shrink-0 hover:scale-105 hover:shadow-[0_4px_16px_rgba(0,107,88,0.18)] transition-all duration-200 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <BrandVerifyIcon className="w-[21px] h-[21px]" />
            </button>
          </Tooltip>
        ) : (
          <>
            <Link
              to="/"
              onClick={() => {
                setMobileOpen(false);
                if (onNewCheck) onNewCheck();
              }}
              className="flex items-center gap-2.5 group focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded-xl pr-1"
              title="MedVerify Home"
              aria-label="MedVerify Home"
            >
              <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-primary/16 via-primary/8 to-primary-fixed/20 dark:from-primary-fixed/16 dark:to-primary/10 border border-primary/25 dark:border-primary-fixed/25 text-primary dark:text-primary-fixed flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                <BrandVerifyIcon className="w-[19px] h-[19px]" />
              </span>
              <span className="font-ui text-[16.5px] font-semibold tracking-[-0.03em] text-on-surface dark:text-white leading-none">
                Med<span className="text-primary dark:text-primary-fixed">Verify</span>
              </span>
            </Link>

            <Tooltip content={isMobile ? 'Close menu' : 'Collapse sidebar'} position={isMobile ? 'bottom' : 'right'}>
              <button
                type="button"
                id={isMobile ? 'mobile-close-sidebar' : 'collapse-sidebar-btn'}
                onClick={() => {
                  if (isMobile) {
                    setMobileOpen(false);
                  } else if (isExpanded) {
                    onToggleExpand();
                  }
                }}
                aria-label={isMobile ? 'Close sidebar' : 'Collapse sidebar'}
                aria-expanded={true}
                className="w-8 h-8 rounded-xl text-on-surface-variant/70 dark:text-white/55 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.07] flex items-center justify-center transition-colors cursor-pointer shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                {isMobile ? (
                  <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" aria-hidden="true">
                    <path d="M6 6L18 18M18 6L6 18" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
                  </svg>
                ) : (
                  <CollapsePanelIcon className="w-[18px] h-[18px]" />
                )}
              </button>
            </Tooltip>
          </>
        )}
      </div>

      {/* Primary Nav Links */}
      <nav className="flex flex-col gap-1" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => renderNavItem(item, expanded))}
      </nav>

      {/* Expanded Recent Archive List (subtle frosted card aesthetic, zero harsh horizontal rules) */}
      {expanded && (
        <div className="mt-7 px-0.5 flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="px-2.5 mb-2.5 flex items-center justify-between">
            <span className="font-ui text-[11px] font-semibold tracking-[0.04em] text-on-surface-variant/55 dark:text-white/40">
              Recent activity
            </span>
          </div>
          {user && recentReports.length > 0 ? (
            <div className="flex flex-col gap-1 overflow-y-auto custom-scrollbar pr-0.5">
              {recentReports.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    if (onSelectReport) onSelectReport(item);
                  }}
                  className="group w-full flex items-center gap-2 text-left px-2.5 py-2 rounded-xl text-[12.5px] font-ui font-medium tracking-[-0.01em] text-on-surface-variant/85 dark:text-white/65 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
                  title={item.claim}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-primary/45 dark:bg-primary-fixed/45 group-hover:bg-primary dark:group-hover:bg-primary-fixed shrink-0 transition-colors" />
                  <span className="truncate">{item.claim}</span>
                </button>
              ))}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (!user) {
                  setMobileOpen(false);
                  onSignInClick();
                }
              }}
              className={`w-full text-left rounded-2xl p-3.5 bg-black/[0.025] dark:bg-white/[0.03] border border-black/[0.05] dark:border-white/[0.06] transition-colors ${
                !user ? 'hover:bg-black/[0.04] dark:hover:bg-white/[0.05] cursor-pointer' : 'cursor-default'
              }`}
            >
              <p className="font-ui text-[12px] text-on-surface-variant/75 dark:text-white/55 leading-relaxed tracking-[-0.005em]">
                {user
                  ? 'Your verified claims will appear here automatically.'
                  : 'Sign in to sync & revisit your verified archive.'}
              </p>
            </button>
          )}
        </div>
      )}

      {!expanded && <div className="flex-1" />}

      {/* Bottom Account Dock (clean architectural frosted card, zero legacy box outlines) */}
      <div className="pt-3 flex flex-col">
        {user ? (
          <div
            className={`flex items-center rounded-2xl bg-white/80 dark:bg-white/[0.05] border border-black/[0.06] dark:border-white/[0.08] shadow-xs ${
              expanded ? 'px-3 py-2.5 justify-between gap-2.5' : 'p-1.5 justify-center mx-auto'
            }`}
          >
            <Tooltip
              content="Edit profile"
              position={expanded ? 'top' : 'right'}
              className={expanded ? 'flex-1 min-w-0' : ''}
            >
              <button
                type="button"
                id="edit-profile-trigger"
                onClick={() => {
                  setMobileOpen(false);
                  onEditProfile?.();
                }}
                aria-label="Edit profile"
                className={`group flex items-center gap-2.5 min-w-0 text-left rounded-xl transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  expanded ? 'w-full hover:opacity-85' : 'hover:scale-105 transition-transform'
                }`}
              >
                {user.picture ? (
                  <img
                    src={user.picture}
                    alt={user.name}
                    width="28"
                    height="28"
                    loading="lazy"
                    decoding="async"
                    className="w-7 h-7 rounded-full object-cover border border-black/10 dark:border-white/15 shrink-0"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-full bg-primary/15 text-primary dark:text-primary-fixed flex items-center justify-center font-ui text-xs font-semibold shrink-0">
                    {(user.name?.[0] || 'U').toUpperCase()}
                  </div>
                )}
                {expanded && (
                  <div className="min-w-0 leading-tight flex-1">
                    <div className="font-ui text-[12.5px] font-semibold tracking-[-0.01em] text-on-surface dark:text-white truncate">
                      {user.name}
                    </div>
                    <div className="font-ui text-[11px] font-medium text-primary dark:text-primary-fixed">
                      {user.points !== undefined ? `${user.points} pts` : 'Verified'}
                    </div>
                  </div>
                )}
              </button>
            </Tooltip>
            {expanded && (
              <Tooltip content="Log Out" position="top">
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    onLogout();
                  }}
                  aria-label="Log Out"
                  className="text-on-surface-variant/65 hover:text-error p-1.5 rounded-xl hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
                >
                  <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" aria-hidden="true">
                    <path
                      d="M15.5 7.5V6.5C15.5 5.1 14.4 4 13 4H7C5.6 4 4.5 5.1 4.5 6.5V17.5C4.5 18.9 5.6 20 7 20H13C14.4 20 15.5 18.9 15.5 17.5V16.5"
                      stroke="currentColor"
                      strokeWidth="1.65"
                      strokeLinecap="round"
                    />
                    <path
                      d="M10.5 12H20M20 12L17.2 9.2M20 12L17.2 14.8"
                      stroke="currentColor"
                      strokeWidth="1.65"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </Tooltip>
            )}
          </div>
        ) : expanded ? (
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              onSignInClick();
            }}
            aria-label="Sign In"
            className="group flex items-center transition-all duration-200 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 gap-3 rounded-2xl bg-white/85 dark:bg-white/[0.06] hover:bg-white dark:hover:bg-white/[0.1] border border-black/[0.07] dark:border-white/[0.09] px-3 py-2.5 w-full shadow-[0_2px_8px_rgba(0,0,0,0.04)]"
          >
            <span className="flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 w-7 h-7 rounded-xl bg-primary/12 dark:bg-primary-fixed/15 text-primary dark:text-primary-fixed">
              <UserNodeIcon className="w-[18px] h-[18px]" />
            </span>
            <div className="flex-1 text-left leading-tight min-w-0">
              <div className="font-ui text-[13px] font-semibold tracking-[-0.015em] text-on-surface dark:text-white">
                Sign In
              </div>
              <div className="font-ui text-[11px] text-on-surface-variant/60 dark:text-white/45">
                Sync verified claims
              </div>
            </div>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              className="w-4 h-4 text-on-surface-variant/45 dark:text-white/35 group-hover:translate-x-0.5 transition-transform shrink-0"
              aria-hidden="true"
            >
              <path
                d="M9.5 6.5L15 12L9.5 17.5"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        ) : (
          <div className="flex justify-center">
            <Tooltip content="Sign In" position="right">
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onSignInClick();
                }}
                aria-label="Sign In"
                className="group flex items-center transition-all duration-200 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 w-10 h-10 rounded-xl justify-center mx-auto text-on-surface-variant/75 dark:text-white/65 hover:text-on-surface dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              >
                <span className="flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105">
                  <UserNodeIcon className="w-[18px] h-[18px]" />
                </span>
              </button>
            </Tooltip>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Collapsible Left Rail / Drawer (borderless & seamless when collapsed) */}
      <aside
        className={`hidden md:flex fixed inset-y-0 left-0 z-40 flex-col transition-[width,background-color] duration-300 ease-out ${
          isExpanded
            ? 'w-64 bg-[#f5f0ec]/86 dark:bg-[#111514]/84 backdrop-blur-2xl'
            : 'w-[68px] bg-transparent'
        }`}
      >
        {renderSidebarBody(isExpanded, false)}
      </aside>

      {/* Mobile Floating Top-Left Hamburger + Brand */}
      <div className="md:hidden fixed top-4 left-4 z-40 flex items-center gap-2">
        <button
          type="button"
          id="mobile-open-sidebar"
          onClick={() => setMobileOpen(true)}
          aria-label="Open navigation menu"
          className="w-10 h-10 rounded-full bg-white/85 dark:bg-[#161b19]/85 backdrop-blur-xl border border-black/[0.08] dark:border-white/[0.09] text-on-surface dark:text-white flex items-center justify-center shadow-soft cursor-pointer"
        >
          <svg viewBox="0 0 24 24" fill="none" className="w-[18px] h-[18px]" aria-hidden="true">
            <path
              d="M4.5 7.5H19.5M4.5 12H14.5M4.5 16.5H19.5"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            />
          </svg>
        </button>
        <Link
          to="/"
          onClick={onNewCheck}
          className="font-ui text-[15px] font-semibold tracking-[-0.025em] text-on-surface dark:text-white px-3.5 py-1.5 rounded-full bg-white/85 dark:bg-[#161b19]/85 backdrop-blur-xl border border-black/[0.08] dark:border-white/[0.09] shadow-xs"
        >
          Med<span className="text-primary dark:text-primary-fixed">Verify</span>
        </Link>
      </div>

      {/* Top-Right Minimal Floating Utility Corner */}
      <div className="fixed top-4 right-4 sm:right-6 z-30 flex items-center gap-2 sm:gap-2.5">
        {onOpenCommandPalette && (
          <>
            <button
              type="button"
              id="command-palette-trigger-mobile"
              onClick={onOpenCommandPalette}
              aria-label="Open command palette"
              className="sm:hidden w-10 h-10 rounded-full bg-white/80 dark:bg-white/[0.06] backdrop-blur-xl border border-black/[0.08] dark:border-white/[0.1] text-on-surface-variant dark:text-white/70 hover:text-primary dark:hover:text-primary-fixed flex items-center justify-center transition-colors shadow-xs cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <svg viewBox="0 0 24 24" fill="none" className="w-[18px] h-[18px]" aria-hidden="true">
                <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.75" />
                <path d="M16 16L20 20" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
              </svg>
            </button>
            <div className="hidden sm:inline-flex">
            <Tooltip content="Command palette (Ctrl/Cmd + K)" position="bottom">
              <button
                type="button"
                id="command-palette-trigger"
                onClick={onOpenCommandPalette}
                aria-label="Open command palette"
                className="inline-flex items-center gap-2 px-3 h-10 rounded-full bg-white/80 dark:bg-white/[0.06] backdrop-blur-xl border border-black/[0.08] dark:border-white/[0.1] text-on-surface-variant dark:text-white/70 hover:text-primary dark:hover:text-primary-fixed font-ui text-xs font-medium transition-colors shadow-xs cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                <span>Search</span>
                <kbd className="px-1.5 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.09] text-[10px] font-semibold tracking-tight">
                  Ctrl K
                </kbd>
              </button>
            </Tooltip>
          </div>
          </>
        )}

        <Tooltip content={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'} position="bottom-end">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className="w-10 h-10 rounded-full bg-white/80 dark:bg-white/[0.06] backdrop-blur-xl border border-black/[0.08] dark:border-white/[0.1] text-on-surface-variant dark:text-white/75 hover:text-primary dark:hover:text-primary-fixed flex items-center justify-center transition-colors shadow-xs cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            <ThemeIcon isDark={theme === 'dark'} className="w-[18px] h-[18px]" />
          </button>
        </Tooltip>

        {user && (
          <button
            type="button"
            onClick={() => navigate('/history')}
            className="flex items-center gap-2 px-4 h-10 rounded-full bg-white/85 dark:bg-white/[0.07] backdrop-blur-xl border border-black/[0.08] dark:border-white/[0.1] text-on-surface dark:text-white font-ui text-xs sm:text-[13px] font-semibold tracking-[-0.01em] hover:border-primary/40 transition-colors shadow-xs cursor-pointer"
          >
            <span className="text-primary dark:text-primary-fixed">
              {user.points !== undefined ? `${user.points} pts` : user.name}
            </span>
          </button>
        )}
      </div>

      {/* Mobile Slide-Over Drawer + Backdrop */}
      {mobileOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 bg-black/50 backdrop-blur-xs"
          onClick={() => setMobileOpen(false)}
        >
          <aside
            className="w-64 h-full bg-white/90 dark:bg-[#111514]/95 backdrop-blur-2xl border-r border-black/[0.07] dark:border-white/[0.08] shadow-float"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarBody(true, true)}
          </aside>
        </div>
      )}
    </>
  );
}
