import React, { useEffect, useState } from 'react';
import { ShieldAlert, Ban } from 'lucide-react';
import { apiFetch } from '../api';

interface SecEvent {
  id: string;
  event_type: string;
  severity: string;
  attempted_email: string;
  actor_email: string;
  ip_address: string;
  user_agent: string;
  notification_sent: boolean;
  created_at: string;
}

interface NotifLog {
  id: string;
  channel: string;
  recipient: string;
  template_name: string;
  status: string;
  error_message: string;
  created_at: string;
}

interface AdminSessionRow {
  id: string;
  email: string;
  ip_address: string;
  user_agent: string;
  expires_at: string;
  revoked_at: string | null;
  last_seen_at: string;
  created_at: string;
}

export function SecurityPage() {
  const [events, setEvents] = useState<SecEvent[]>([]);
  const [notifs, setNotifs] = useState<NotifLog[]>([]);
  const [sessions, setSessions] = useState<AdminSessionRow[]>([]);
  const [tab, setTab] = useState<'EVENTS' | 'SESSIONS' | 'NOTIFICATIONS'>('EVENTS');
  const [error, setError] = useState('');

  async function load() {
    try {
      const data = await apiFetch<{
        events: SecEvent[];
        notifications: NotifLog[];
        adminSessions: AdminSessionRow[];
      }>('/api/admin/security');
      setEvents(data.events);
      setNotifs(data.notifications);
      setSessions(data.adminSessions);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load security audit data.');
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function revokeSession(id: string) {
    if (!window.confirm('Revoke this administrator session immediately?')) return;
    await apiFetch(`/api/admin/security/sessions/${id}/revoke`, { method: 'POST' });
    load();
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, marginBottom: 6 }}>Security Events & Audit Logs</h1>
      <p style={{ color: 'var(--mut)', fontSize: 13.5, marginBottom: 18 }}>
        Unauthorized login attempts, OTP lockouts, active admin sessions, and outbound Resend/webhook delivery records.
      </p>

      {error && <div className="alert bad">{error}</div>}

      <div className="tabs">
        <button type="button" className={`tab ${tab === 'EVENTS' ? 'on' : ''}`} onClick={() => setTab('EVENTS')}>
          Security Events ({events.length})
        </button>
        <button type="button" className={`tab ${tab === 'SESSIONS' ? 'on' : ''}`} onClick={() => setTab('SESSIONS')}>
          Admin Sessions ({sessions.length})
        </button>
        <button type="button" className={`tab ${tab === 'NOTIFICATIONS' ? 'on' : ''}`} onClick={() => setTab('NOTIFICATIONS')}>
          Notification Logs ({notifs.length})
        </button>
      </div>

      {tab === 'EVENTS' && (
        <div className="card tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Event Type</th>
                <th>Severity</th>
                <th>Attempted / Actor Email</th>
                <th>IP & User-Agent</th>
                <th>Alert Email</th>
                <th>Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {events.map((ev) => (
                <tr key={ev.id}>
                  <td className="mono" style={{ fontSize: 12 }}>
                    {ev.severity === 'HIGH' && <ShieldAlert size={13} style={{ color: 'var(--bad)', verticalAlign: 'middle', marginRight: 5 }} />}
                    {ev.event_type}
                  </td>
                  <td>
                    <span className={`badge ${ev.severity === 'HIGH' || ev.severity === 'CRITICAL' ? 'bad' : ev.severity === 'MEDIUM' ? 'warn' : 'ok'}`}>
                      {ev.severity}
                    </span>
                  </td>
                  <td className="mono" style={{ fontSize: 12 }}>{ev.attempted_email || ev.actor_email || '-'}</td>
                  <td className="mono" style={{ fontSize: 11.5, color: 'var(--mut)', maxWidth: 260 }}>
                    <div>{ev.ip_address || '-'}</div>
                    <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.user_agent}</div>
                  </td>
                  <td>{ev.notification_sent ? <span className="badge ok">Sent</span> : <span className="badge">-</span>}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{new Date(ev.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'SESSIONS' && (
        <div className="card tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Admin Email</th>
                <th>IP</th>
                <th>Status</th>
                <th>Last Seen</th>
                <th>Expires</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => {
                const revoked = Boolean(s.revoked_at);
                const expired = new Date(s.expires_at).getTime() <= Date.now();
                return (
                  <tr key={s.id}>
                    <td className="mono" style={{ fontSize: 12.5 }}>{s.email}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{s.ip_address || '-'}</td>
                    <td>
                      <span className={`badge ${revoked || expired ? 'bad' : 'ok'}`}>
                        {revoked ? 'Revoked' : expired ? 'Expired' : 'Active'}
                      </span>
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>{new Date(s.last_seen_at).toLocaleString()}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{new Date(s.expires_at).toLocaleString()}</td>
                    <td>
                      {!revoked && !expired && (
                        <button type="button" className="btn bad sm" onClick={() => revokeSession(s.id)}>
                          <Ban size={13} /> Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'NOTIFICATIONS' && (
        <div className="card tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Channel</th>
                <th>Template</th>
                <th>Recipient</th>
                <th>Status</th>
                <th>Error</th>
                <th>Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {notifs.map((n) => (
                <tr key={n.id}>
                  <td className="mono" style={{ fontSize: 12 }}>{n.channel}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{n.template_name}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{n.recipient || '-'}</td>
                  <td>
                    <span className={`badge ${n.status === 'SENT' ? 'ok' : n.status === 'FAILED' ? 'bad' : 'warn'}`}>
                      {n.status}
                    </span>
                  </td>
                  <td style={{ fontSize: 12, color: 'var(--bad)' }}>{n.error_message}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{new Date(n.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
