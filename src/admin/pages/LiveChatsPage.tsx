import React, { useEffect, useRef, useState } from 'react';
import { Bell, BookPlus, Hand, RotateCcw, Send, XCircle } from 'lucide-react';
import { apiFetch } from '../api';

interface ChatSession {
  id: string;
  full_name: string;
  visitor_category: string;
  profile_source: string;
  mobile_country_code: string;
  mobile_number: string;
  email: string;
  status: 'AI_ACTIVE' | 'WAITING_FOR_ADMIN' | 'ADMIN_TAKEOVER' | 'CLOSED';
  escalation_deadline_at: string | null;
  unread_admin_count: number;
  last_message_at: string;
  latestMessage?: { content: string; sender_type: string; created_at: string } | null;
}

interface ChatMsg {
  id: string;
  session_id: string;
  sender_type: 'VISITOR' | 'AI' | 'ADMIN' | 'SYSTEM';
  sender_name: string;
  content: string;
  created_at: string;
}

interface UnansweredQ {
  id: string;
  session_id: string;
  question: string;
  status: string;
  created_at: string;
}

const KB_CATEGORIES = [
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

function playAlertTone() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.18);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
  } catch {
    // Ignore autoplay restriction
  }
}

export function LiveChatsPage({ initialSessionId }: { initialSessionId?: string | null }) {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [unanswered, setUnanswered] = useState<UnansweredQ[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialSessionId || null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [replyText, setReplyText] = useState('');
  const [error, setError] = useState('');
  const [kbModal, setKbModal] = useState<UnansweredQ | null>(null);
  const [kbForm, setKbForm] = useState({ category: 'Frequently asked questions', title: '', content: '', keywords: '' });
  const [nowTick, setNowTick] = useState(Date.now());
  const [notifEnabled, setNotifEnabled] = useState(
    typeof Notification !== 'undefined' && Notification.permission === 'granted'
  );
  const transcriptRef = useRef<HTMLDivElement>(null);

  async function loadList() {
    try {
      const data = await apiFetch<{ sessions: ChatSession[]; unansweredQuestions: UnansweredQ[] }>('/api/admin/chats');
      setSessions(data.sessions);
      setUnanswered(data.unansweredQuestions);
      if (!selectedId && data.sessions.length > 0) {
        setSelectedId(data.sessions[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load live chats.');
    }
  }

  async function loadDetail(sid: string) {
    try {
      const data = await apiFetch<{ session: ChatSession; messages: ChatMsg[] }>(`/api/admin/chats/${sid}`);
      setMessages(data.messages);
      setSessions((prev) => prev.map((s) => (s.id === sid ? { ...s, ...data.session, unread_admin_count: 0 } : s)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load chat thread.');
    }
  }

  useEffect(() => {
    loadList();
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);
    const poll = setInterval(() => {
      loadList();
      if (selectedId) loadDetail(selectedId);
    }, 5000);
    return () => {
      clearInterval(timer);
      clearInterval(poll);
    };
  }, [selectedId]);

  useEffect(() => {
    if (initialSessionId) setSelectedId(initialSessionId);
  }, [initialSessionId]);

  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
  }, [selectedId]);

  useEffect(() => {
    if (transcriptRef.current) {
      transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
    }
  }, [messages]);

  // WebSocket listener for instant admin notifications & live chat frames
  useEffect(() => {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(`${proto}//${location.host}/ws?role=admin`);
      ws.onmessage = (ev) => {
        try {
          const evt = JSON.parse(ev.data);
          if (evt.event === 'visitor:verified') {
            playAlertTone();
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              new Notification('New Verified Visitor', {
                body: `${evt.data?.session?.full_name || 'Visitor'} unlocked AI chat`,
              });
            }
            loadList();
          } else if (evt.event === 'chat:escalation') {
            playAlertTone();
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              new Notification('URGENT: Out-of-KB Question (5m Timer)', {
                body: evt.data?.unansweredQuestion?.question || 'Visitor needs human takeover',
              });
            }
            loadList();
            if (selectedId && evt.data?.session?.id === selectedId) {
              loadDetail(selectedId);
            }
          } else if (evt.event === 'chat:message' && evt.data?.message) {
            if (evt.data.sessionId === selectedId) {
              setMessages((prev) =>
                prev.some((m) => m.id === evt.data.message.id) ? prev : [...prev, evt.data.message]
              );
            }
            loadList();
          } else if (evt.event === 'chat:timeout' || evt.event === 'session:updated') {
            loadList();
            if (selectedId && evt.data?.session?.id === selectedId) {
              loadDetail(selectedId);
            }
          }
        } catch {
          // ignore frame parse error
        }
      };
    } catch {
      // Fallback polling already active
    }
    return () => {
      ws?.close();
    };
  }, [selectedId]);

  async function requestBrowserNotifications() {
    if (typeof Notification === 'undefined') return;
    const perm = await Notification.requestPermission();
    setNotifEnabled(perm === 'granted');
  }

  async function handleTakeover(sid: string) {
    setError('');
    await apiFetch(`/api/admin/chats/${sid}/takeover`, { method: 'POST' });
    await loadList();
    await loadDetail(sid);
  }

  async function handleHandback(sid: string) {
    setError('');
    await apiFetch(`/api/admin/chats/${sid}/handback`, { method: 'POST' });
    await loadList();
    await loadDetail(sid);
  }

  async function handleClose(sid: string) {
    if (!window.confirm('Close this visitor chat session?')) return;
    setError('');
    await apiFetch(`/api/admin/chats/${sid}/close`, { method: 'POST' });
    await loadList();
    await loadDetail(sid);
  }

  async function handleSendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId || !replyText.trim()) return;
    const text = replyText.trim();
    setReplyText('');
    const res = await apiFetch<{ message: ChatMsg }>(`/api/admin/chats/${selectedId}/message`, {
      method: 'POST',
      body: JSON.stringify({ message: text }),
    });
    setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
    loadList();
  }

  async function handleSaveToKb(e: React.FormEvent) {
    e.preventDefault();
    if (!kbModal) return;
    await apiFetch(`/api/admin/unanswered/${kbModal.id}/add-to-kb`, {
      method: 'POST',
      body: JSON.stringify({
        category: kbForm.category,
        title: kbForm.title,
        content: kbForm.content,
        keywords: kbForm.keywords
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    });
    setKbModal(null);
    loadList();
  }

  const activeSession = sessions.find((s) => s.id === selectedId) || null;
  const sessionUnanswered = unanswered.filter((u) => u.session_id === selectedId);
  const pendingUnanswered = unanswered.filter((u) => u.status === 'PENDING' || u.status === 'TIMED_OUT');

  function formatCountdown(deadline: string | null) {
    if (!deadline) return null;
    const sec = Math.max(0, Math.floor((new Date(deadline).getTime() - nowTick) / 1000));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 style={{ fontSize: 24 }}>Live Chat Monitor & Human Takeover</h1>
          <p style={{ color: 'var(--mut)', fontSize: 13.5 }}>
            Real-time verified conversations, 5-minute escalation countdowns, direct human takeover, and 1-click Knowledge Base resolution.
          </p>
        </div>
        <button type="button" className={`btn ${notifEnabled ? 'ok' : 'alt'} sm`} onClick={requestBrowserNotifications}>
          <Bell size={14} /> {notifEnabled ? 'Browser Alerts Active' : 'Enable Browser Alerts'}
        </button>
      </div>

      {error && <div className="alert bad">{error}</div>}

      <div className="chat-layout">
        {/* Session list */}
        <div className="card">
          <h3 style={{ marginBottom: 12 }}>Active Sessions ({sessions.length})</h3>
          <div className="chat-list">
            {sessions.length === 0 ? (
              <p style={{ color: 'var(--mut)', fontSize: 13 }}>No visitor sessions yet.</p>
            ) : (
              sessions.map((s) => {
                const cd = s.status === 'WAITING_FOR_ADMIN' ? formatCountdown(s.escalation_deadline_at) : null;
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={`chat-item ${s.id === selectedId ? 'on' : ''} ${s.status === 'WAITING_FOR_ADMIN' ? 'urgent' : ''}`}
                    onClick={() => setSelectedId(s.id)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <strong>{s.full_name}</strong>
                      {s.unread_admin_count > 0 && <span className="badge warn">{s.unread_admin_count}</span>}
                    </div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--mut)', margin: '2px 0 6px' }}>
                      {s.visitor_category} · {s.profile_source}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <span
                        className={`badge ${
                          s.status === 'WAITING_FOR_ADMIN'
                            ? 'warn'
                            : s.status === 'ADMIN_TAKEOVER'
                              ? 'ok'
                              : s.status === 'CLOSED'
                                ? 'bad'
                                : ''
                        }`}
                      >
                        {s.status}
                      </span>
                      {cd && <span className="mono" style={{ fontSize: 12, color: 'var(--warn)' }}>{cd}</span>}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Active Conversation Thread */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column' }}>
          {!activeSession ? (
            <div style={{ color: 'var(--mut)' }}>Select a verified visitor session to monitor or take over.</div>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, paddingBottom: 12, borderBottom: '1px solid var(--line)' }}>
                <div>
                  <h3>
                    {activeSession.full_name}{' '}
                    <span className="badge">{activeSession.visitor_category}</span>
                  </h3>
                  <div className="mono" style={{ fontSize: 12, color: 'var(--mut)' }}>
                    {activeSession.email} · {activeSession.mobile_country_code} {activeSession.mobile_number} · via {activeSession.profile_source}
                  </div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {activeSession.status !== 'ADMIN_TAKEOVER' && activeSession.status !== 'CLOSED' && (
                    <button type="button" className="btn warn sm" onClick={() => handleTakeover(activeSession.id)}>
                      <Hand size={14} /> Take Over Chat
                    </button>
                  )}
                  {activeSession.status === 'ADMIN_TAKEOVER' && (
                    <button type="button" className="btn ok sm" onClick={() => handleHandback(activeSession.id)}>
                      <RotateCcw size={14} /> Hand Back to AI
                    </button>
                  )}
                  {activeSession.status !== 'CLOSED' && (
                    <button type="button" className="btn bad sm" onClick={() => handleClose(activeSession.id)}>
                      <XCircle size={14} /> Close Session
                    </button>
                  )}
                </div>
              </div>

              {activeSession.status === 'WAITING_FOR_ADMIN' && (
                <div className="alert warn" style={{ marginTop: 12, marginBottom: 0 }}>
                  Visitor asked an Out-of-KB question. Fallback triggers in{' '}
                  <strong className="mono">{formatCountdown(activeSession.escalation_deadline_at) || '0:00'}</strong> unless you click{' '}
                  <strong>Take Over Chat</strong>.
                </div>
              )}

              <div className="chat-transcript" ref={transcriptRef}>
                {messages.map((m) => (
                  <div key={m.id} className={`msg ${m.sender_type.toLowerCase()}`}>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--mut)', marginBottom: 3 }}>
                      {m.sender_type} · {m.sender_name || m.sender_type} · {new Date(m.created_at).toLocaleTimeString()}
                    </div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{m.content}</div>
                  </div>
                ))}
              </div>

              <form onSubmit={handleSendReply} style={{ display: 'flex', gap: 10 }}>
                <input
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  disabled={activeSession.status === 'CLOSED'}
                  placeholder={
                    activeSession.status === 'CLOSED'
                      ? 'Session closed'
                      : 'Reply directly as Yashwanth (auto-engages Human Takeover)…'
                  }
                  style={{
                    flex: 1,
                    background: 'var(--chip)',
                    border: '1px solid var(--line)',
                    borderRadius: 8,
                    padding: '10px 14px',
                    color: 'var(--tx)',
                  }}
                />
                <button type="submit" className="btn" disabled={activeSession.status === 'CLOSED' || !replyText.trim()}>
                  <Send size={14} /> Send
                </button>
              </form>

              {sessionUnanswered.length > 0 && (
                <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px dashed var(--line)' }}>
                  <h4 className="mono" style={{ fontSize: 12.5, color: 'var(--warn)', marginBottom: 8 }}>
                    UNANSWERED QUESTIONS IN THIS SESSION
                  </h4>
                  {sessionUnanswered.map((uq) => (
                    <div
                      key={uq.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 8,
                        border: '1px solid var(--line)',
                        marginBottom: 6,
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 13.5 }}>{uq.question}</div>
                        <span className="badge" style={{ marginTop: 4 }}>{uq.status}</span>
                      </div>
                      {uq.status !== 'ADDED_TO_KB' && (
                        <button
                          type="button"
                          className="btn alt sm"
                          onClick={() => {
                            setKbModal(uq);
                            setKbForm({
                              category: 'Frequently asked questions',
                              title: uq.question,
                              content: '',
                              keywords: '',
                            });
                          }}
                        >
                          <BookPlus size={14} /> Add to KB
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Global Unanswered Questions Queue */}
      <div className="card" style={{ marginTop: 20 }}>
        <h3 style={{ marginBottom: 10 }}>All Pending / Timed-Out Unanswered Questions ({pendingUnanswered.length})</h3>
        {pendingUnanswered.length === 0 ? (
          <p style={{ color: 'var(--mut)', fontSize: 13.5 }}>All unanswered questions have been resolved.</p>
        ) : (
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th>Question</th>
                  <th>Status</th>
                  <th>Asked At</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {pendingUnanswered.map((uq) => (
                  <tr key={uq.id}>
                    <td>{uq.question}</td>
                    <td><span className="badge warn">{uq.status}</span></td>
                    <td className="mono" style={{ fontSize: 12 }}>{new Date(uq.created_at).toLocaleString()}</td>
                    <td style={{ display: 'flex', gap: 8 }}>
                      <button type="button" className="btn alt sm" onClick={() => setSelectedId(uq.session_id)}>
                        View Chat
                      </button>
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => {
                          setKbModal(uq);
                          setKbForm({
                            category: 'Frequently asked questions',
                            title: uq.question,
                            content: '',
                            keywords: '',
                          });
                        }}
                      >
                        <BookPlus size={14} /> Add to KB
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add to KB Modal */}
      {kbModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.65)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 100,
            padding: 20,
          }}
        >
          <form className="card" style={{ width: 'min(540px, 100%)', background: 'var(--panel)' }} onSubmit={handleSaveToKb}>
            <h3 style={{ marginBottom: 8 }}>Add Answer to AI Knowledge Base</h3>
            <p style={{ color: 'var(--mut)', fontSize: 13, marginBottom: 14 }}>
              Once saved, future AI queries will answer this accurately without escalating.
            </p>
            <div className="fld">
              <label>Category</label>
              <select value={kbForm.category} onChange={(e) => setKbForm({ ...kbForm, category: e.target.value })}>
                {KB_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="fld">
              <label>Question / Topic</label>
              <input required value={kbForm.title} onChange={(e) => setKbForm({ ...kbForm, title: e.target.value })} />
            </div>
            <div className="fld">
              <label>Verified Fact / Answer</label>
              <textarea required value={kbForm.content} onChange={(e) => setKbForm({ ...kbForm, content: e.target.value })} />
            </div>
            <div className="fld">
              <label>Keywords (comma-separated)</label>
              <input value={kbForm.keywords} onChange={(e) => setKbForm({ ...kbForm, keywords: e.target.value })} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn alt" onClick={() => setKbModal(null)}>
                Cancel
              </button>
              <button type="submit" className="btn ok">
                Save to Knowledge Base
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
