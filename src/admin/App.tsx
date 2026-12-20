import React, { Component, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Briefcase,
  LogOut,
  Menu,
  Moon,
  Settings,
  Shield,
  Sun,
  X,
  ExternalLink,
} from 'lucide-react';
import { apiFetch } from './api';
import { AdminLogin } from './pages/AdminLogin';
import { OverviewPage } from './pages/OverviewPage';
import { PortfolioCmsPage } from './pages/PortfolioCmsPage';
import { SecurityPage } from './pages/SecurityPage';
import { SettingsPage } from './pages/SettingsPage';

interface AdminIdentity {
  email: string;
  displayName: string;
  role: string;
}

class AdminErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Unexpected rendering error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="login-wrap">
          <div className="card login-card">
            <h2 style={{ color: 'var(--bad)', marginBottom: 8 }}>Admin UI Error</h2>
            <p style={{ color: 'var(--mut)', marginBottom: 14 }}>{this.state.message}</p>
            <button
              type="button"
              className="btn"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.href = '/admin';
              }}
            >
              Reload Control Plane
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const NAV_ITEMS = [
  { path: '/admin', label: 'Overview', icon: Activity },
  { path: '/admin/portfolio', label: 'Portfolio CMS', icon: Briefcase },
  { path: '/admin/security', label: 'Security & Logs', icon: Shield },
  { path: '/admin/settings', label: 'Settings', icon: Settings },
] as const;

function normalizeRoute(pathname: string): string {
  if (pathname === '/AdminLogin' || pathname === '/AdminLogin/') return '/AdminLogin';
  if (pathname.startsWith('/admin/portfolio')) return '/admin/portfolio';
  if (pathname.startsWith('/admin/security')) return '/admin/security';
  if (pathname.startsWith('/admin/settings')) return '/admin/settings';
  if (pathname === '/admin' || pathname === '/admin/') return '/admin';
  return '/admin';
}

const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const ACTIVITY_PING_INTERVAL_MS = 60 * 1000;

function formatIdleNotice(timeoutMs: number): string {
  const mins = Math.max(1, Math.round(timeoutMs / 60000));
  return `Your admin session expired after ${mins} minute${mins === 1 ? '' : 's'} of inactivity. Please sign in again.`;
}

function AdminAppShell() {
  const [route, setRoute] = useState<string>(() => normalizeRoute(window.location.pathname));
  const [authChecked, setAuthChecked] = useState(false);
  const [admin, setAdmin] = useState<AdminIdentity | null>(null);
  const [idleTimeoutMs, setIdleTimeoutMs] = useState<number>(DEFAULT_IDLE_TIMEOUT_MS);
  const [sessionNotice, setSessionNotice] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const lastActivityRef = useRef<number>(Date.now());
  const lastPingRef = useRef<number>(Date.now());
  const loggingOutRef = useRef<boolean>(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const navigate = useCallback((target: string) => {
    const clean = normalizeRoute(target);
    if (window.location.pathname !== clean) {
      window.history.pushState({}, '', clean);
    }
    setRoute(clean);
    setMobileNavOpen(false);
  }, []);

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth > 960) setMobileNavOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    const onPop = () => {
      setRoute(normalizeRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<{ authenticated: boolean; admin: AdminIdentity; idleTimeoutSeconds?: number }>('/api/admin/auth/me')
      .then((res) => {
        if (!active) return;
        if (res.authenticated && res.admin) {
          if (typeof res.idleTimeoutSeconds === 'number' && res.idleTimeoutSeconds > 0) {
            setIdleTimeoutMs(res.idleTimeoutSeconds * 1000);
          }
          setAdmin(res.admin);
          if (window.location.pathname === '/AdminLogin') {
            navigate('/admin');
          }
        } else {
          setAdmin(null);
          if (window.location.pathname !== '/AdminLogin') {
            navigate('/AdminLogin');
          }
        }
      })
      .catch(() => {
        if (!active) return;
        setAdmin(null);
        if (window.location.pathname !== '/AdminLogin') {
          navigate('/AdminLogin');
        }
      })
      .finally(() => {
        if (active) setAuthChecked(true);
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  const handleLogout = useCallback(
    async (notice = '') => {
      if (loggingOutRef.current) return;
      loggingOutRef.current = true;
      try {
        await apiFetch('/api/admin/auth/logout', { method: 'POST' });
      } catch {
        // Clear local state regardless
      } finally {
        setSessionNotice(notice);
        setAdmin(null);
        navigate('/AdminLogin');
        loggingOutRef.current = false;
      }
    },
    [navigate]
  );

  useEffect(() => {
    if (!admin) return;

    const now = Date.now();
    lastActivityRef.current = now;
    lastPingRef.current = now;
    loggingOutRef.current = false;

    const checkAndEnforceIdle = (): boolean => {
      if (Date.now() - lastActivityRef.current >= idleTimeoutMs) {
        void handleLogout(formatIdleNotice(idleTimeoutMs));
        return true;
      }
      return false;
    };

    const onActivity = () => {
      if (checkAndEnforceIdle()) return;
      const t = Date.now();
      lastActivityRef.current = t;
      if (t - lastPingRef.current >= ACTIVITY_PING_INTERVAL_MS) {
        lastPingRef.current = t;
        apiFetch<{ ok?: boolean; idleTimeoutSeconds?: number }>('/api/admin/auth/ping', { method: 'POST' })
          .then((res) => {
            if (typeof res?.idleTimeoutSeconds === 'number' && res.idleTimeoutSeconds > 0) {
              setIdleTimeoutMs(res.idleTimeoutSeconds * 1000);
            }
          })
          .catch(() => {
            // 401 handler dispatches admin-session-expired if session was invalidated
          });
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkAndEnforceIdle();
      }
    };

    const onSessionExpired = (ev: Event) => {
      if (loggingOutRef.current) return;
      const detail = ev instanceof CustomEvent ? String(ev.detail || '') : '';
      setSessionNotice(detail || formatIdleNotice(idleTimeoutMs));
      setAdmin(null);
      navigate('/AdminLogin');
    };

    const onIdleTimeoutUpdated = (ev: Event) => {
      if (ev instanceof CustomEvent) {
        const secs = Number(ev.detail);
        if (Number.isFinite(secs) && secs >= 60) {
          setIdleTimeoutMs(secs * 1000);
          lastActivityRef.current = Date.now();
        }
      }
    };

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'pointerdown',
    ];
    events.forEach((evt) =>
      window.addEventListener(evt, onActivity, evt === 'scroll' ? { passive: true, capture: true } : { passive: true })
    );
    window.addEventListener('focus', checkAndEnforceIdle);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('admin-session-expired', onSessionExpired);
    window.addEventListener('admin-idle-timeout-updated', onIdleTimeoutUpdated);

    const timer = window.setInterval(checkAndEnforceIdle, 5000);

    return () => {
      events.forEach((evt) =>
        window.removeEventListener(evt, onActivity, evt === 'scroll' ? { capture: true } : undefined)
      );
      window.removeEventListener('focus', checkAndEnforceIdle);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('admin-session-expired', onSessionExpired);
      window.removeEventListener('admin-idle-timeout-updated', onIdleTimeoutUpdated);
      window.clearInterval(timer);
    };
  }, [admin, idleTimeoutMs, handleLogout, navigate]);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('th', next);
    } catch {
      // ignore
    }
  }

  if (!authChecked) {
    return (
      <div className="login-wrap">
        <div className="card mono" style={{ padding: '18px 24px' }}>
          Verifying administrator session…
        </div>
      </div>
    );
  }

  if (!admin || route === '/AdminLogin') {
    return (
      <AdminLogin
        notice={sessionNotice}
        onSuccess={(identity) => {
          setSessionNotice('');
          setAdmin(identity);
          navigate('/admin');
        }}
      />
    );
  }

  return (
    <div className="adm-shell">
      {mobileNavOpen && (
        <div
          className="adm-backdrop"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside className={`adm-side ${mobileNavOpen ? 'open' : ''}`} aria-label="Admin navigation">
        <div className="adm-side-head">
          <div className="adm-brand">
            <b className="mono">~/ADMIN-CONTROL-PLANE</b>
            <small className="mono">{admin.email}</small>
          </div>
          <button
            type="button"
            className="adm-side-close"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation menu"
          >
            <X size={16} />
          </button>
        </div>

        <nav style={{ display: 'grid', gap: 4 }}>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = route === item.path;
            return (
              <button
                key={item.path}
                type="button"
                className={`adm-nav-btn ${active ? 'on' : ''}`}
                onClick={() => navigate(item.path)}
              >
                <span className="adm-nav-left">
                  <Icon size={16} />
                  <span>{item.label}</span>
                </span>
              </button>
            );
          })}
        </nav>

        <div style={{ marginTop: 'auto', paddingTop: 14, borderTop: '1px solid var(--line)', display: 'grid', gap: 8 }}>
          <a href="/" className="adm-nav-btn" style={{ textDecoration: 'none' }}>
            <span className="adm-nav-left">
              <ExternalLink size={16} />
              <span>View Public Site</span>
            </span>
          </a>
          <button type="button" className="adm-nav-btn" onClick={() => void handleLogout()} style={{ color: 'var(--bad)' }}>
            <span className="adm-nav-left">
              <LogOut size={16} />
              <span>Sign Out</span>
            </span>
          </button>
        </div>
      </aside>

      <div className="adm-main">
        <header className="adm-top">
          <div className="adm-top-meta">
            <button
              type="button"
              className="btn alt sm adm-menu-btn"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileNavOpen}
            >
              <Menu size={16} />
            </button>
            <div className="mono" style={{ fontSize: 12.5, color: 'var(--mut)' }}>
              ROLE: <span style={{ color: 'var(--ok)' }}>{admin.role}</span>
              <span className="adm-top-status"> · SESSION VERIFIED</span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
            <button type="button" className="btn alt sm" onClick={toggleTheme} aria-label="Toggle color theme">
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
        </header>

        <main className="adm-content">
          {route === '/admin' && <OverviewPage onNavigate={navigate} />}
          {route === '/admin/portfolio' && <PortfolioCmsPage />}
          {route === '/admin/security' && <SecurityPage />}
          {route === '/admin/settings' && <SettingsPage />}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AdminErrorBoundary>
      <AdminAppShell />
    </AdminErrorBoundary>
  );
}
