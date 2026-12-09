import { useEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Outlet, Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Library,
  PlusCircle,
  LogOut,
  SlidersHorizontal,
  UserCircle,
  ChevronDown,
  Bell,
  Star,
  Sparkles,
} from 'lucide-react';
import { FAVORITES_LABEL, type Profile } from '@app/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import PageLoader from '../../components/ui/PageLoader';
import Footer from '../../components/Footer';
import VerifyEmailBanner from '../../components/VerifyEmailBanner';
import PullToRefresh from '../../components/ui/PullToRefresh';

// Primary nav: the everyday decision surface first, then the full library,
// personal favorites and the import action. `end` keeps /app from matching
// every child route.
const NAV_ITEMS = [
  { to: '/app', label: 'For you', icon: Sparkles, end: true },
  { to: '/app/library', label: 'Library', icon: Library, end: false },
  { to: '/app/favorites', label: FAVORITES_LABEL, icon: Star, end: false },
  { to: '/app/add', label: 'Add content', icon: PlusCircle, end: false },
];

// Per-user hint that onboarding is done, so a returning user is not blocked by a
// loader on every app open. It is only a hint: the /profile fetch still runs in
// the background and corrects it.
function wasConfigured(key: string): boolean {
  if (!key) return false;
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function rememberConfigured(key: string, configured: boolean): void {
  if (!key) return;
  try {
    if (configured) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch {
    // Storage unavailable: the loader simply shows each time.
  }
}

export default function AppLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // One-shot onboarding gate. We verify once on mount. After the first profile
  // save, SettingsPage navigates away; while the profile is still unconfigured
  // we re-verify on route changes and hold the gate in "checking" during that
  // fetch, so we never redirect on a stale notConfigured value (the bug: going
  // to the library right after the first save bounced back to settings because
  // the async /profile fetch had not resolved yet). Once configured, we stop
  // re-fetching on every navigation — no per-route loader, no extra call.
  //
  // A returning user who already finished onboarding skips the blocking loader:
  // we remember that per user and verify in the background (see configuredKey).
  const configuredKey = user ? `rw.profileConfigured.${user.sub}` : '';
  const [checking, setChecking] = useState(() => !wasConfigured(configuredKey));
  const [notConfigured, setNotConfigured] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement>(null);

  // Close the user dropdown on an outside click or Escape.
  useEffect(() => {
    if (!userMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUserMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [userMenuOpen]);

  // While onboarding is still pending we re-verify on each route change and
  // block with the loader until the fetch resolves (prevents the stale-state
  // bounce). Once configured, the gate is satisfied for the rest of the session
  // and we skip the per-navigation refetch entirely.
  const configuredRef = useRef(false);

  useEffect(() => {
    if (configuredRef.current) return; // already past onboarding — no refetch
    let active = true;
    // Only block the UI with the loader when we have no prior "configured" hint.
    if (!wasConfigured(configuredKey)) setChecking(true);
    (async () => {
      try {
        const profile = await api.get<Profile>('/profile');
        if (!active) return;
        const stillNotConfigured = Boolean(profile.notConfigured);
        setNotConfigured(stillNotConfigured);
        if (!stillNotConfigured) {
          configuredRef.current = true;
          rememberConfigured(configuredKey, true);
        } else {
          rememberConfigured(configuredKey, false);
        }
      } catch {
        // On a load error, don't trap the user — let them through.
        if (active) setNotConfigured(false);
      } finally {
        if (active) setChecking(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [location.pathname, configuredKey]);

  const onLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  if (checking) return <PageLoader />;

  const onSetupPage = location.pathname.startsWith('/app/settings');
  if (notConfigured && !onSetupPage) {
    return <Navigate to="/app/settings" replace />;
  }

  const locked = notConfigured; // hide nav links while onboarding

  return (
    <div className="flex min-h-dvh flex-col bg-gray-50 pb-[calc(4rem+max(0.25rem,calc(env(safe-area-inset-bottom)-1rem)))] md:pb-0">
      {/* Solid white strip under the status bar (iOS 26 tints it from a fixed top element). */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 z-[60] bg-white"
        style={{ height: 'env(safe-area-inset-top)' }}
      />
      <header className="app-header sticky top-0 z-30 border-b border-gray-200 bg-white">
        <div className="app-shell-width flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link to="/app" className="flex items-center gap-2 font-semibold text-gray-900">
              <img src="/logo.svg" alt="" className="h-6 w-6" />
              <span className="hidden sm:inline">Read Worthy</span>
              <span className="sm:hidden">Read Worthy</span>
            </Link>
            {!locked && (
              // Desktop: full nav. Mobile uses the bottom tab bar below.
              <nav className="hidden gap-1 text-sm md:flex">
                {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    className={({ isActive }) =>
                      `inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
                        isActive
                          ? 'bg-indigo-50 text-indigo-700'
                          : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                      }`
                    }
                  >
                    <Icon className="h-4 w-4" />
                    {label}
                  </NavLink>
                ))}
              </nav>
            )}
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex items-center text-sm" ref={userMenuRef}>
              <button
                type="button"
                onClick={() => setUserMenuOpen((o) => !o)}
                aria-haspopup="menu"
                aria-expanded={userMenuOpen}
                className="inline-flex items-center gap-2 rounded-md px-2 py-1.5 font-medium text-gray-600 hover:bg-gray-100"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-indigo-100 text-indigo-700">
                  {user?.picture ? (
                    <img
                      src={user.picture}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  ) : (
                    <UserCircle className="h-5 w-5" />
                  )}
                </span>
                <span className="hidden max-w-[12rem] truncate lg:inline">{user?.email}</span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${userMenuOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {userMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full z-40 mt-1 w-60 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg"
                >
                  <div className="border-b border-gray-100 px-4 py-3">
                    <p className="truncate text-sm font-medium text-gray-900">{user?.email}</p>
                    <span
                      className={`mt-1 inline-block rounded px-2 py-0.5 text-xs font-semibold ${
                        user?.role === 'ADMIN'
                          ? 'bg-indigo-100 text-indigo-700'
                          : 'bg-gray-100 text-gray-500'
                      }`}
                    >
                      {user?.role === 'ADMIN' ? 'Admin' : 'User'}
                    </span>
                  </div>
                  <NavLink
                    to="/app/settings"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-2 px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50"
                    role="menuitem"
                  >
                    <SlidersHorizontal className="h-4 w-4 text-gray-500" />
                    Knowledge profile
                  </NavLink>
                  <NavLink
                    to="/app/notifications"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-2 px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50"
                    role="menuitem"
                  >
                    <Bell className="h-4 w-4 text-gray-500" />
                    Notifications
                  </NavLink>
                  <NavLink
                    to="/app/profile"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-2 px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50"
                    role="menuitem"
                  >
                    <UserCircle className="h-4 w-4 text-gray-500" />
                    My account
                  </NavLink>
                  <button
                    onClick={() => {
                      setUserMenuOpen(false);
                      void onLogout();
                    }}
                    className="flex w-full items-center gap-2 border-t border-gray-100 px-4 py-2.5 text-left text-sm font-medium text-indigo-600 hover:bg-indigo-50"
                    role="menuitem"
                  >
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <VerifyEmailBanner />

      <main ref={mainRef} className="app-main relative flex-1">
        <PullToRefresh scrollRef={mainRef}>
          <div className="app-shell-width">
            <Outlet />
          </div>
        </PullToRefresh>
      </main>

      <Footer />

      {!locked && (
        <nav
          aria-label="Primary"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-200 bg-white pb-[max(0.25rem,calc(env(safe-area-inset-bottom)-1rem))] md:hidden"
        >
          <div className="grid grid-cols-4">
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex flex-col items-center gap-0.5 px-1 py-2 text-[0.65rem] font-medium ${
                    isActive ? 'text-indigo-700' : 'text-gray-500'
                  }`
                }
              >
                <Icon className="h-5 w-5" />
                {label}
              </NavLink>
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}
