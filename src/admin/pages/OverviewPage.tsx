import React, { useEffect, useState } from 'react';
import { apiFetch } from '../api';

interface OverviewData {
  metrics: {
    totalVisitors: number;
    waitingForAdmin: number;
    activeTakeovers: number;
    pendingUnanswered: number;
    activeKbEntries: number;
    highSecurityAlerts: number;
    totalProjects: number;
  };
  recentSecurityEvents: Array<{
    id: string;
    event_type: string;
    severity: string;
    attempted_email: string;
    actor_email: string;
    ip_address: string;
    created_at: string;
  }>;
  integrations: Record<string, boolean>;
}

export function OverviewPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<OverviewData>('/api/admin/overview')
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="alert bad">{error}</div>;
  if (!data) return <div className="card mono">Loading control plane telemetry…</div>;

  const m = data.metrics;
  const kpis = [
    { label: 'Waiting for Admin (5m)', val: m.waitingForAdmin, path: '/admin/chats', highlight: m.waitingForAdmin > 0 },
    { label: 'Active Human Takeovers', val: m.activeTakeovers, path: '/admin/chats' },
    { label: 'Unanswered Questions', val: m.pendingUnanswered, path: '/admin/chats' },
    { label: 'Verified Visitors', val: m.totalVisitors, path: '/admin/visitors' },
    { label: 'Active KB Entries', val: m.activeKbEntries, path: '/admin/knowledge-base' },
    { label: 'High/Critical Security Alerts', val: m.highSecurityAlerts, path: '/admin/security' },
    { label: 'Portfolio Projects', val: m.totalProjects, path: '/admin/portfolio' },
  ];

  return (
    <div>
      <h1 style={{ fontSize: 24, marginBottom: 6 }}>Control Plane Overview</h1>
      <p style={{ color: 'var(--mut)', marginBottom: 20 }}>
        Live operational status across Supabase CMS, verified visitor chats, 5-minute escalation jobs, and security audit logs.
      </p>

      <div className="grid-kpis">
        {kpis.map((k) => (
          <button
            key={k.label}
            type="button"
            className="card"
            onClick={() => onNavigate(k.path)}
            style={{
              textAlign: 'left',
              cursor: 'pointer',
              borderColor: k.highlight ? 'var(--warn)' : undefined,
            }}
          >
            <div className="kpi-lbl">{k.label}</div>
            <div className="kpi-val" style={{ color: k.highlight ? 'var(--warn)' : undefined }}>
              {k.val}
            </div>
          </button>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 18 }}>
        <div className="card">
          <h3 style={{ marginBottom: 12 }}>Integration Health</h3>
          <div className="tbl-wrap">
            <table>
              <tbody>
                {Object.entries(data.integrations).map(([k, ok]) => (
                  <tr key={k}>
                    <td className="mono">{k}</td>
                    <td>
                      <span className={`badge ${ok ? 'ok' : 'warn'}`}>{ok ? 'Configured' : 'Missing Env'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3>Recent Security Events</h3>
            <button type="button" className="btn alt sm" onClick={() => onNavigate('/admin/security')}>
              View All
            </button>
          </div>
          {data.recentSecurityEvents.length === 0 ? (
            <p style={{ color: 'var(--mut)', fontSize: 13.5 }}>No security events recorded yet.</p>
          ) : (
            <div className="tbl-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Severity</th>
                    <th>Email</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentSecurityEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td className="mono" style={{ fontSize: 12 }}>{ev.event_type}</td>
                      <td>
                        <span className={`badge ${ev.severity === 'HIGH' || ev.severity === 'CRITICAL' ? 'bad' : 'ok'}`}>
                          {ev.severity}
                        </span>
                      </td>
                      <td className="mono" style={{ fontSize: 12 }}>{ev.attempted_email || ev.actor_email || '-'}</td>
                      <td className="mono" style={{ fontSize: 11.5, color: 'var(--mut)' }}>
                        {new Date(ev.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
