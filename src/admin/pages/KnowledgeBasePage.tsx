import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Edit3, Power } from 'lucide-react';
import { apiFetch } from '../api';

interface KbEntry {
  id: string;
  category: string;
  title: string;
  content: string;
  keywords: string[];
  is_active: boolean;
  sort_order: number;
  updated_at: string;
}

interface KbHistoryRow {
  id: string;
  action: string;
  category: string;
  title: string;
  changed_by: string;
  created_at: string;
}

const CATEGORIES = [
  'Personal information',
  'Professional summary',
  'Work experience',
  'Technical skills',
  'Certifications',
  'Education',
  'Projects',
  'Achievements',
  'Working location preferences',
  'Career preferences',
  'Frequently asked questions',
  'Custom information',
];

export function KnowledgeBasePage() {
  const [entries, setEntries] = useState<KbEntry[]>([]);
  const [history, setHistory] = useState<KbHistoryRow[]>([]);
  const [instructions, setInstructions] = useState({
    system_instructions: '',
    greeting_message: "Hi, I'm Yashwanth's portfolio AI assistant. How can I help you?",
    is_active: true,
  });
  const [tab, setTab] = useState<'ENTRIES' | 'INSTRUCTIONS' | 'HISTORY'>('ENTRIES');
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [editing, setEditing] = useState<Partial<KbEntry> & { keywordsText?: string } | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  async function load() {
    try {
      const params = new URLSearchParams();
      if (search) params.set('q', search);
      if (catFilter !== 'ALL') params.set('category', catFilter);
      const res = await apiFetch<{
        entries: KbEntry[];
        history: KbHistoryRow[];
        instructions: { system_instructions: string; greeting_message: string; is_active: boolean };
      }>(`/api/admin/kb?${params.toString()}`);
      setEntries(res.entries);
      setHistory(res.history);
      if (res.instructions) setInstructions(res.instructions);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load knowledge base.');
    }
  }

  useEffect(() => {
    load();
  }, [catFilter]);

  async function saveEntry(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setError('');
    await apiFetch('/api/admin/kb', {
      method: 'POST',
      body: JSON.stringify({
        id: editing.id,
        category: editing.category || CATEGORIES[0],
        title: editing.title || '',
        content: editing.content || '',
        keywords: (editing.keywordsText || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        is_active: editing.is_active !== false,
      }),
    });
    setEditing(null);
    setStatusMsg('Knowledge Base entry saved.');
    load();
  }

  async function toggleEntry(id: string) {
    await apiFetch(`/api/admin/kb/${id}/toggle`, { method: 'PATCH' });
    load();
  }

  async function deleteEntry(id: string) {
    if (!window.confirm('Delete this Knowledge Base entry?')) return;
    await apiFetch(`/api/admin/kb/${id}`, { method: 'DELETE' });
    load();
  }

  async function saveInstructions(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    await apiFetch('/api/admin/kb/instructions', {
      method: 'POST',
      body: JSON.stringify(instructions),
    });
    setStatusMsg('Custom AI instructions saved.');
    load();
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 style={{ fontSize: 24 }}>AI Knowledge Base</h1>
          <p style={{ color: 'var(--mut)', fontSize: 13.5 }}>
            The chatbot strictly answers ONLY from active entries here. Anything unsupported triggers 5-minute human escalation.
          </p>
        </div>
        <button
          type="button"
          className="btn"
          onClick={() =>
            setEditing({
              category: CATEGORIES[0],
              title: '',
              content: '',
              keywordsText: '',
              is_active: true,
            })
          }
        >
          <Plus size={15} /> Add Knowledge Entry
        </button>
      </div>

      {statusMsg && <div className="alert ok">{statusMsg}</div>}
      {error && <div className="alert bad">{error}</div>}

      <div className="tabs">
        <button type="button" className={`tab ${tab === 'ENTRIES' ? 'on' : ''}`} onClick={() => setTab('ENTRIES')}>
          Entries ({entries.length})
        </button>
        <button type="button" className={`tab ${tab === 'INSTRUCTIONS' ? 'on' : ''}`} onClick={() => setTab('INSTRUCTIONS')}>
          Custom AI Instructions
        </button>
        <button type="button" className={`tab ${tab === 'HISTORY' ? 'on' : ''}`} onClick={() => setTab('HISTORY')}>
          Knowledge History ({history.length})
        </button>
      </div>

      {tab === 'ENTRIES' && (
        <>
          <div className="card" style={{ marginBottom: 16, display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <input
              placeholder="Search knowledge base…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && load()}
              style={{
                flex: 1,
                minWidth: 220,
                background: 'var(--chip)',
                border: '1px solid var(--line)',
                borderRadius: 8,
                padding: '9px 12px',
                color: 'var(--tx)',
              }}
            />
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              style={{
                background: 'var(--chip)',
                border: '1px solid var(--line)',
                borderRadius: 8,
                padding: '9px 12px',
                color: 'var(--tx)',
              }}
            >
              <option value="ALL">All Categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <button type="button" className="btn alt" onClick={load}>
              Search
            </button>
          </div>

          {editing && (
            <form className="card" style={{ marginBottom: 18 }} onSubmit={saveEntry}>
              <h3 style={{ marginBottom: 12 }}>{editing.id ? 'Edit Knowledge Entry' : 'New Knowledge Entry'}</h3>
              <div className="fld">
                <label>Category</label>
                <select value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value })}>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="fld">
                <label>Topic / Question</label>
                <input required value={editing.title || ''} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
              </div>
              <div className="fld">
                <label>Fact / Grounded Answer</label>
                <textarea required value={editing.content || ''} onChange={(e) => setEditing({ ...editing, content: e.target.value })} />
              </div>
              <div className="fld">
                <label>Keywords (comma-separated)</label>
                <input
                  value={editing.keywordsText ?? (editing.keywords || []).join(', ')}
                  onChange={(e) => setEditing({ ...editing, keywordsText: e.target.value })}
                />
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="submit" className="btn ok">Save Entry</button>
                <button type="button" className="btn alt" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </form>
          )}

          {entries.length === 0 ? (
            <div className="card" style={{ color: 'var(--mut)' }}>
              No knowledge base entries found. Add entries so the AI chatbot can answer visitor questions strictly from verified facts.
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              {entries.map((entry) => (
                <div key={entry.id} className="card" style={{ opacity: entry.is_active ? 1 : 0.6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                    <div>
                      <span className="badge">{entry.category}</span>{' '}
                      <span className={`badge ${entry.is_active ? 'ok' : 'bad'}`}>
                        {entry.is_active ? 'Active' : 'Disabled'}
                      </span>
                      <h3 style={{ marginTop: 8 }}>{entry.title}</h3>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="button" className="btn alt sm" onClick={() => toggleEntry(entry.id)}>
                        <Power size={13} /> {entry.is_active ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        className="btn alt sm"
                        onClick={() => setEditing({ ...entry, keywordsText: (entry.keywords || []).join(', ') })}
                      >
                        <Edit3 size={13} /> Edit
                      </button>
                      <button type="button" className="btn bad sm" onClick={() => deleteEntry(entry.id)}>
                        <Trash2 size={13} /> Delete
                      </button>
                    </div>
                  </div>
                  <p style={{ marginTop: 8, color: 'var(--mut)', whiteSpace: 'pre-wrap' }}>{entry.content}</p>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {tab === 'INSTRUCTIONS' && (
        <form className="card" onSubmit={saveInstructions}>
          <h3 style={{ marginBottom: 12 }}>Custom AI Assistant Instructions</h3>
          <div className="fld">
            <label>Visitor Welcome Greeting</label>
            <input
              required
              value={instructions.greeting_message}
              onChange={(e) => setInstructions({ ...instructions, greeting_message: e.target.value })}
            />
          </div>
          <div className="fld">
            <label>Custom System Instructions (Tone, formatting, strict rules)</label>
            <textarea
              style={{ minHeight: 160 }}
              value={instructions.system_instructions}
              onChange={(e) => setInstructions({ ...instructions, system_instructions: e.target.value })}
              placeholder="e.g., Always respond concisely with DevOps clarity. Never extrapolate unmentioned salary or notice period details."
            />
          </div>
          <button type="submit" className="btn ok">Save Instructions</button>
        </form>
      )}

      {tab === 'HISTORY' && (
        <div className="card tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Action</th>
                <th>Category</th>
                <th>Topic</th>
                <th>Changed By</th>
                <th>Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td><span className="badge">{h.action}</span></td>
                  <td>{h.category}</td>
                  <td>{h.title}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{h.changed_by}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{new Date(h.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
