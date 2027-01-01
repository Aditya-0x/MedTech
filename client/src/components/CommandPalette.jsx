import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AboutIcon,
  ArchiveIcon,
  ClaimsIcon,
  ContactIcon,
  ThemeIcon,
  TruMedsIcon,
  UserNodeIcon,
} from './SidebarIcons';

function CommandSearchIcon({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.75" />
      <path d="M16 16L20 20" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

export default function CommandPalette({
  isOpen,
  onClose,
  theme,
  user,
  recentReports = [],
  onNavigate,
  onToggleTheme,
  onExploreSample,
  onSignInClick,
  onLogout,
  onSelectReport,
  onEditProfile,
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setActiveIndex(0);
    if (listRef.current) listRef.current.scrollTop = 0;
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
      if (listRef.current) listRef.current.scrollTop = 0;
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  const actions = useMemo(() => {
    const base = [
      {
        id: 'nav-claims',
        group: 'Navigate',
        label: 'Verify Claims',
        description: 'Check a health claim or upload a screenshot',
        keywords: 'home verify fact check claim',
        Icon: ClaimsIcon,
        run: () => onNavigate('/'),
      },
      {
        id: 'nav-trumeds',
        group: 'Navigate',
        label: 'TruMeds Generic Finder',
        description: 'Find affordable generics and nearby pharmacies',
        keywords: 'medicine drug generic pharmacy prescription price',
        Icon: TruMedsIcon,
        run: () => onNavigate('/trumeds'),
      },
      {
        id: 'nav-archive',
        group: 'Navigate',
        label: user ? 'Clinical Archive' : 'Clinical Archive (Sign in required)',
        description: 'Review saved claim verifications',
        keywords: 'history saved archive reports',
        Icon: ArchiveIcon,
        run: () => (user ? onNavigate('/history') : onSignInClick()),
      },
      {
        id: 'nav-about',
        group: 'Navigate',
        label: 'About MedVerify',
        description: 'Platform overview and methodology',
        keywords: 'about info creator',
        Icon: AboutIcon,
        run: () => onNavigate('/about'),
      },
      {
        id: 'nav-contact',
        group: 'Navigate',
        label: 'Contact',
        description: 'Send feedback or questions',
        keywords: 'contact email feedback support',
        Icon: ContactIcon,
        run: () => onNavigate('/contact'),
      },
      {
        id: 'action-sample',
        group: 'Quick Actions',
        label: 'Load Sample Claim',
        description: 'Fill the verifier with an example clinical claim',
        keywords: 'explore example sample demo',
        Icon: ClaimsIcon,
        run: () => onExploreSample(),
      },
      {
        id: 'action-theme',
        group: 'Quick Actions',
        label: theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode',
        description: `Current theme: ${theme === 'dark' ? 'Dark' : 'Light'}`,
        keywords: 'theme dark light appearance color mode',
        Icon: (props) => <ThemeIcon isDark={theme === 'dark'} {...props} />,
        run: () => onToggleTheme(),
      },
      ...(user && onEditProfile
        ? [
            {
              id: 'action-edit-profile',
              group: 'Account',
              label: 'Edit Profile',
              description: 'Update your display name, photo, or cartoon avatar',
              keywords: 'profile avatar photo picture name settings account',
              Icon: UserNodeIcon,
              run: () => onEditProfile(),
            },
          ]
        : []),
      user
        ? {
            id: 'action-logout',
            group: 'Account',
            label: 'Log Out',
            description: `Signed in as ${user.email || user.name}`,
            keywords: 'logout sign out account',
            Icon: UserNodeIcon,
            run: () => onLogout(),
          }
        : {
            id: 'action-signin',
            group: 'Account',
            label: 'Sign In',
            description: 'Sync and archive your verified reports',
            keywords: 'login sign in auth otp google account',
            Icon: UserNodeIcon,
            run: () => onSignInClick(),
          },
    ];

    if (user && Array.isArray(recentReports) && recentReports.length > 0) {
      recentReports.slice(0, 6).forEach((report) => {
        const verdictLabel = report.verdict?.verdict || 'UNVERIFIED';
        base.push({
          id: `report-${report.id}`,
          group: 'Recent Reports',
          label: report.claim,
          description: `Verdict: ${verdictLabel}`,
          keywords: `report history ${verdictLabel} ${report.verdict?.headline || ''}`,
          Icon: ArchiveIcon,
          run: () => onSelectReport(report),
        });
      });
    }

    return base;
  }, [theme, user, recentReports, onNavigate, onToggleTheme, onExploreSample, onSignInClick, onLogout, onSelectReport, onEditProfile]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter((item) =>
      `${item.label} ${item.description} ${item.keywords} ${item.group}`.toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!isOpen) return;
    const activeEl = listRef.current?.querySelector(`[data-command-index="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        const chosen = filtered[activeIndex];
        onClose();
        chosen.run();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, filtered, activeIndex, onClose]);

  if (!isOpen) return null;

  const grouped = [];
  let runningIdx = 0;
  for (const item of filtered) {
    let group = grouped.find((g) => g.name === item.group);
    if (!group) {
      group = { name: item.group, items: [] };
      grouped.push(group);
    }
    group.items.push({ ...item, flatIndex: runningIdx });
    runningIdx += 1;
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center pt-[12vh] px-4 bg-black/45 backdrop-blur-xs animate-fade-in-up"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        className="w-full max-w-xl rounded-3xl bg-white/95 dark:bg-[#161a19]/95 backdrop-blur-2xl border border-black/[0.08] dark:border-white/[0.11] shadow-[0_24px_80px_rgba(0,0,0,0.28)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-black/[0.07] dark:border-white/[0.08]">
          <span className="text-on-surface-variant/70 dark:text-white/55 shrink-0">
            <CommandSearchIcon className="w-[18px] h-[18px]" />
          </span>
          <input
            ref={inputRef}
            id="command-palette-input"
            type="text"
            role="combobox"
            aria-expanded={filtered.length > 0}
            aria-controls="command-palette-listbox"
            aria-activedescendant={filtered.length > 0 ? `cmd-opt-${activeIndex}` : undefined}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a page, run an action, or open a recent report..."
            aria-label="Search commands"
            autoComplete="off"
            className="flex-1 bg-transparent border-none outline-none font-ui text-sm text-on-surface dark:text-white placeholder:text-on-surface-variant/55 dark:placeholder:text-white/40"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="px-2 py-0.5 rounded-lg bg-black/[0.05] dark:bg-white/[0.08] font-ui text-[11px] font-medium text-on-surface-variant dark:text-white/60 hover:text-on-surface dark:hover:text-white cursor-pointer"
          >
            Esc
          </button>
        </div>

        <div
          ref={listRef}
          id="command-palette-listbox"
          role="listbox"
          aria-label="Commands"
          className="max-h-[52vh] overflow-y-auto py-2 px-2 custom-scrollbar"
        >
          {filtered.length === 0 ? (
            <p className="px-4 py-8 text-center font-ui text-sm text-on-surface-variant dark:text-white/55">
              No matching commands for &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : (
            grouped.map((group) => (
              <div key={group.name} role="group" aria-label={group.name} className="mb-2 last:mb-0">
                <div aria-hidden="true" className="px-3 pt-2 pb-1 font-ui text-[10.5px] font-semibold uppercase tracking-[0.06em] text-on-surface-variant/55 dark:text-white/40">
                  {group.name}
                </div>
                {group.items.map((item) => {
                  const isActive = item.flatIndex === activeIndex;
                  const { Icon } = item;
                  return (
                    <button
                      key={item.id}
                      id={`cmd-opt-${item.flatIndex}`}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-command-index={item.flatIndex}
                      onMouseEnter={() => setActiveIndex(item.flatIndex)}
                      onClick={() => {
                        onClose();
                        item.run();
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-left transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-primary/10 dark:bg-primary-fixed/12 text-on-surface dark:text-white'
                          : 'text-on-surface-variant dark:text-white/75 hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <span
                        className={`shrink-0 ${
                          isActive ? 'text-primary dark:text-primary-fixed' : 'opacity-70'
                        }`}
                      >
                        <Icon className="w-[18px] h-[18px]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="font-ui text-[13.5px] font-medium truncate">
                          {item.label}
                        </div>
                        <div className="font-ui text-[11.5px] text-on-surface-variant/65 dark:text-white/45 truncate">
                          {item.description}
                        </div>
                      </div>
                      {isActive && (
                        <span className="font-ui text-[11px] font-medium text-primary dark:text-primary-fixed shrink-0">
                          ↵
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="px-4 py-2 border-t border-black/[0.06] dark:border-white/[0.07] flex items-center justify-between font-ui text-[11px] text-on-surface-variant/55 dark:text-white/40">
          <span>↑↓ Navigate · ↵ Select · Esc Close</span>
          <span className="hidden sm:inline">Ctrl/⌘ + K</span>
        </div>
      </div>
    </div>
  );
}
