import React, { Component, useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  Briefcase,
  LogOut,
  MessageSquare,
  Moon,
  Settings,
  Shield,
  Sun,
  Users,
  ExternalLink,
} from 'lucide-react';
import { apiFetch } from './api';
import { AdminLogin } from './pages/AdminLogin';
import { OverviewPage } from './pages/OverviewPage';
import { PortfolioCmsPage } from './pages/PortfolioCmsPage';
import { VisitorsPage } from './pages/VisitorsPage';
import { LiveChatsPage } from './pages/LiveChatsPage';
import { KnowledgeBasePage } from './pages/KnowledgeBasePage';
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
  { path: '/admin/visitors', label: 'Visitors', icon: Users },
  { path: '/admin/chats', label: 'Live Chats', icon: MessageSquare },
  { path: '/admin/knowledge-base', label: 'Knowledge Base', icon: BookOpen },
  { path: '/admin/security', label: 'Security & Logs', icon: Shield },
  { path: '/admin/settings', label: 'Settings', icon: Settings },
] as const;

function normalizeRoute(pathname: string): string {
  if (pathname === '/AdminLogin' || pathname === '/AdminLogin/') return '/AdminLogin';
  if (pathname.startsWith('/admin/portfolio')) return '/admin/portfolio';
  if (pathname.startsWith('/admin/visitors')) return '/admin/visitors';
  if (pathname.startsWith('/admin/chats')) return '/admin/chats';
  if (pathname.startsWith('/admin/knowledge-base')) return '/admin/knowledge-base';
  if (pathname.startsWith('/admin/security')) return '/admin/security';
  if (pathname.startsWith('/admin/settings')) return '/admin/settings';
  if (pathname === '/admin' || pathname === '/admin/') return '/admin';
  return '/admin';
}

function AdminAppShell() {
  const [route, setRoute] = useState<string>(() => normalizeRoute(window.location.pathname));
  const [authChecked, setAuthChecked] = useState(false);
  const [admin, setAdmin] = useState<AdminIdentity | null>(null);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [waitingBadge, setWaitingBadge] = useState<number>(0);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  function navigate(target: string) {
    const clean = normalizeRoute(target);
    if (window.location.pathname !== clean) {
      window.history.pushState({}, '', clean);
    }
    setRoute(clean);
  }

  useEffect(() => {
    const onPop = () => {
      setRoute(normalizeRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<{ authenticated: boolean; admin: AdminIdentity }>('/api/admin/auth/me')
      .then((res) => {
        if (!active) return;
        if (res.authenticated && res.admin) {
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
  }, []);

  // Refresh live escalation badge & subscribe to admin WS alerts while authenticated
  useEffect(() => {
    if (!admin) return;
    let cancelled = false;

    const refreshWaitingCount = () => {
      apiFetch<{ metrics?: { waitingForAdmin?: number } }>('/api/admin/overview')
        .then((res) => {
          if (!cancelled && typeof res.metrics?.waitingForAdmin === 'number') {
            setWaitingBadge(res.metrics.waitingForAdmin);
          }
        })
        .catch(() => {
          // Non-fatal
        });
    };

    refreshWaitingCount();
    const poll = setInterval(refreshWaitingCount, 12000);

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(`${proto}//${location.host}/ws?role=admin`);
      ws.onmessage = (ev) => {
        try {
          const pkt = JSON.parse(ev.data);
          if (
            pkt.event === 'chat:escalation' ||
            pkt.event === 'chat:timeout' ||
            pkt.event === 'session:updated' ||
            pkt.event === 'visitor:verified'
          ) {
            refreshWaitingCount();
          }
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }

    return () => {
      cancelled = true;
      clearInterval(poll);
      ws?.close();
    };
  }, [admin]);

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

  async function handleLogout() {
    try {
      await apiFetch('/api/admin/auth/logout', { method: 'POST' });
    } catch {
      // Clear local state regardless
    }
    setAdmin(null);
    navigate('/AdminLogin');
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
        onSuccess={(identity) => {
          setAdmin(identity);
          navigate('/admin');
        }}
      />
    );
  }

  return (
    <div className="adm-shell">
      <aside className="adm-side">
        <div className="adm-brand">
          <b className="mono">~/ADMIN-CONTROL-PLANE</b>
          <small className="mono">{admin.email}</small>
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
                {item.path === '/admin/chats' && waitingBadge > 0 && (
                  <span className="badge warn">{waitingBadge}</span>
                )}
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
          <button type="button" className="adm-nav-btn" onClick={handleLogout} style={{ color: 'var(--bad)' }}>
            <span className="adm-nav-left">
              <LogOut size={16} />
              <span>Sign Out</span>
            </span>
          </button>
        </div>
      </aside>

      <div className="adm-main">
        <header className="adm-top">
          <div className="mono" style={{ fontSize: 12.5, color: 'var(--mut)' }}>
            ROLE: <span style={{ color: 'var(--ok)' }}>{admin.role}</span> · SESSION VERIFIED
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {waitingBadge > 0 && (
              <button type="button" className="btn warn sm" onClick={() => navigate('/admin/chats')}>
                {waitingBadge} Waiting for Takeover
              </button>
            )}
            <button type="button" className="btn alt sm" onClick={toggleTheme} aria-label="Toggle color theme">
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
        </header>

        <main className="adm-content">
          {route === '/admin' && <OverviewPage onNavigate={navigate} />}
          {route === '/admin/portfolio' && <PortfolioCmsPage />}
          {route === '/admin/visitors' && (
            <VisitorsPage
              onOpenChat={(sessionId) => {
                setSelectedChatId(sessionId);
                navigate('/admin/chats');
              }}
            />
          )}
          {route === '/admin/chats' && <LiveChatsPage initialSessionId={selectedChatId} />}
          {route === '/admin/knowledge-base' && <KnowledgeBasePage />}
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
