import React, { useEffect, useState } from 'react';
import { apiFetch } from '../api';

interface VisitorRow {
  id: string;
  full_name: string;
  visitor_category: string;
  profile_source: string;
  mobile_country_code: string;
  mobile_number: string;
  email: string;
  is_verified: boolean;
  verified_at: string | null;
  status: string;
  ip_address: string;
  user_agent: string;
  last_message_at: string;
  created_at: string;
}

export function VisitorsPage({ onOpenChat }: { onOpenChat: (sessionId: string) => void }) {
  const [visitors, setVisitors] = useState<VisitorRow[]>([]);
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<{ visitors: VisitorRow[] }>('/api/admin/visitors')
      .then((res) => setVisitors(res.visitors))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const filtered = visitors.filter((v) => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return (
      v.full_name.toLowerCase().includes(q) ||
      v.email.toLowerCase().includes(q) ||
      v.visitor_category.toLowerCase().includes(q) ||
      v.profile_source.toLowerCase().includes(q)
    );
  });

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 style={{ fontSize: 24 }}>Verified Visitors</h1>
          <p style={{ color: 'var(--mut)', fontSize: 13.5 }}>Every visitor must complete email OTP verification before accessing the AI chat.</p>
        </div>
        <input
          placeholder="Search name, email, category, source…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          style={{
            background: 'var(--chip)',
            border: '1px solid var(--line)',
            borderRadius: 8,
            padding: '9px 14px',
            color: 'var(--tx)',
            minWidth: 260,
          }}
        />
      </div>

      {error && <div className="alert bad">{error}</div>}
      {loading ? (
        <div className="card mono">Loading visitor sessions…</div>
      ) : filtered.length === 0 ? (
        <div className="card" style={{ color: 'var(--mut)' }}>No verified visitors match the current filter.</div>
      ) : (
        <div className="card tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Visitor</th>
                <th>Category & Source</th>
                <th>Mobile</th>
                <th>Status</th>
                <th>IP / Device</th>
                <th>Verified</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((v) => (
                <tr key={v.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{v.full_name}</div>
                    <div className="mono" style={{ fontSize: 12, color: 'var(--dock)' }}>{v.email}</div>
                  </td>
                  <td>
                    <span className="badge">{v.visitor_category}</span>{' '}
                    <span className="badge ok">{v.profile_source}</span>
                  </td>
                  <td className="mono" style={{ fontSize: 12.5 }}>
                    {v.mobile_country_code} {v.mobile_number}
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        v.status === 'WAITING_FOR_ADMIN'
                          ? 'warn'
                          : v.status === 'ADMIN_TAKEOVER'
                            ? 'ok'
                            : v.status === 'CLOSED'
                              ? 'bad'
                              : ''
                      }`}
                    >
                      {v.status}
                    </span>
                  </td>
                  <td className="mono" style={{ fontSize: 11.5, color: 'var(--mut)', maxWidth: 220 }}>
                    <div>{v.ip_address || '-'}</div>
                    <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v.user_agent}</div>
                  </td>
                  <td className="mono" style={{ fontSize: 11.5 }}>
                    {v.verified_at ? new Date(v.verified_at).toLocaleString() : 'Pending'}
                  </td>
                  <td>
                    <button type="button" className="btn alt sm" onClick={() => onOpenChat(v.id)}>
                      Open Chat
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
