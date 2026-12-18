import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, Upload } from 'lucide-react';
import { apiFetch } from '../api';

interface CmsState {
  profiles: Array<{
    id: string;
    full_name: string;
    headline: string;
    location: string;
    projects_completed_count: number;
    availability_status: string;
    is_published: boolean;
  }>;
  summaries: Array<{ id: string; summary_text: string; is_published: boolean }>;
  experiences: Array<{
    id: string;
    company: string;
    role: string;
    start_date: string;
    end_date: string | null;
    is_published: boolean;
    responsibilities: Array<{ id: string; description: string }>;
    skills: Array<{ id: string; skill_name: string }>;
  }>;
  education: Array<{
    id: string;
    level: string;
    institute: string;
    year_of_passing: string;
    marks: string;
    is_published: boolean;
  }>;
  certs: Array<{
    id: string;
    name: string;
    issuer: string;
    valid_from: string;
    valid_to: string | null;
    credential_url: string;
    is_published: boolean;
  }>;
  skillCategories: Array<{
    id: string;
    name: string;
    icon_key: string;
    is_published: boolean;
    skills: Array<{ id: string; name: string }>;
  }>;
  achievements: Array<{
    id: string;
    title: string;
    completions?: string;
    description: string;
    image_url: string;
    proof_url: string;
    is_published: boolean;
  }>;
  projects: Array<{
    id: string;
    title: string;
    description: string;
    image_url: string;
    status_label: string;
    is_published: boolean;
    technologies: Array<{ id: string; name: string }>;
    links: Array<{ id: string; label: string; url: string }>;
  }>;
  contactInfo: Array<{
    id: string;
    email: string;
    phone: string;
    location: string;
    whatsapp_url: string;
    instagram_url: string;
    is_published: boolean;
  }>;
  socialLinks: Array<{
    id: string;
    platform: string;
    label: string;
    url: string;
    is_published: boolean;
  }>;
  workProjects?: Array<{
    id: string;
    experience_id: string | null;
    name: string;
    version: string;
    status: string;
    overview_items?: Array<{ group?: string; key: string; value: string }>;
    description_points: string[];
    is_published: boolean;
  }>;
}

type CmsTab = 'PROFILE' | 'EXPERIENCE' | 'EDUCATION' | 'CERTS' | 'SKILLS' | 'ACHIEVEMENTS' | 'PROJECTS' | 'CONTACT' | 'IMPORT';

export function PortfolioCmsPage() {
  const [cms, setCms] = useState<CmsState | null>(null);
  const [tab, setTab] = useState<CmsTab>('PROFILE');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  // Form states
  const [profileForm, setProfileForm] = useState({
    id: '',
    full_name: '',
    headline: '',
    location: '',
    projects_completed_count: 0,
    availability_status: 'Ready=True  OpenToWork=True',
    is_published: true,
    summary_text: '',
  });
  const [expForm, setExpForm] = useState<{
    id?: string;
    company: string;
    role: string;
    start_date: string;
    end_date: string;
    is_published: boolean;
    responsibilitiesText: string;
    skillsText: string;
  } | null>(null);
  const [workProjForm, setWorkProjForm] = useState<{
    id?: string;
    experience_id: string;
    name: string;
    version: string;
    status: string;
    overviewGroups: Array<{ name: string; items: Array<{ key: string; value: string }> }>;
    descriptionPointsText: string;
    is_published: boolean;
  } | null>(null);
  const [eduForm, setEduForm] = useState<{
    id?: string;
    level: string;
    institute: string;
    year_of_passing: string;
    marks: string;
    is_published: boolean;
  } | null>(null);
  const [certForm, setCertForm] = useState<{
    id?: string;
    name: string;
    issuer: string;
    valid_from: string;
    valid_to: string;
    credential_url: string;
    is_published: boolean;
  } | null>(null);
  const [skillCatForm, setSkillCatForm] = useState<{
    id?: string;
    name: string;
    icon_key: string;
    is_published: boolean;
    skillsText: string;
  } | null>(null);
  const [achForm, setAchForm] = useState<{
    id?: string;
    title: string;
    completions: string;
    description: string;
    image_url: string;
    proof_url: string;
    is_published: boolean;
  } | null>(null);
  const [projForm, setProjForm] = useState<{
    id?: string;
    title: string;
    description: string;
    image_url: string;
    status_label: string;
    is_published: boolean;
    techText: string;
    links: Array<{ label: string; url: string }>;
  } | null>(null);
  const [contactForm, setContactForm] = useState({
    id: '',
    email: '',
    phone: '',
    location: '',
    whatsapp_url: '',
    instagram_url: '',
    is_published: true,
  });
  const [socialForm, setSocialForm] = useState<{
    id?: string;
    platform: string;
    label: string;
    url: string;
    is_published: boolean;
  } | null>(null);

  const [legacyPreview, setLegacyPreview] = useState<{
    alreadyImported: boolean;
    existingProfileCount: number;
    snapshot: Record<string, unknown>;
  } | null>(null);

  async function loadAll() {
    setError('');
    try {
      const data = await apiFetch<CmsState>('/api/admin/cms/all');
      setCms(data);
      const p = data.profiles[0];
      const s = data.summaries[0];
      if (p || s) {
        setProfileForm({
          id: p?.id || '',
          full_name: p?.full_name || '',
          headline: p?.headline || '',
          location: p?.location || '',
          projects_completed_count: p?.projects_completed_count || 0,
          availability_status: p?.availability_status || 'Ready=True  OpenToWork=True',
          is_published: p?.is_published ?? true,
          summary_text: s?.summary_text || '',
        });
      }
      const c = data.contactInfo[0];
      if (c) {
        setContactForm({
          id: c.id,
          email: c.email,
          phone: c.phone || '',
          location: c.location || '',
          whatsapp_url: c.whatsapp_url || '',
          instagram_url: c.instagram_url || '',
          is_published: c.is_published,
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load portfolio CMS.');
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function uploadImage(file: File, folder: 'projects' | 'achievements', onUrl: (url: string) => void) {
    setError('');
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiFetch<{ url: string }>('/api/admin/cms/upload-image', {
          method: 'POST',
          body: JSON.stringify({
            filename: file.name,
            mimeType: file.type,
            base64Data: String(reader.result),
            folder,
          }),
        });
        onUrl(res.url);
        setMsg('Image uploaded to Supabase Storage.');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Upload failed.');
      }
    };
    reader.readAsDataURL(file);
  }

  async function reorderList(
    table: 'work_experiences' | 'work_experience_projects' | 'education_records' | 'certifications' | 'skill_categories' | 'achievements' | 'projects' | 'social_links',
    ids: string[],
    index: number,
    dir: -1 | 1
  ) {
    const next = [...ids];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    await apiFetch('/api/admin/cms/reorder', {
      method: 'POST',
      body: JSON.stringify({ table, orderedIds: next }),
    });
    loadAll();
  }

  async function confirmDelete(endpoint: string, label: string) {
    if (!window.confirm(`Delete "${label}"? This immediately updates the live portfolio.`)) return;
    await apiFetch(endpoint, { method: 'DELETE' });
    setMsg(`Deleted ${label}.`);
    loadAll();
  }

  if (!cms && !error) return <div className="card mono">Loading Portfolio CMS…</div>;

  return (
    <div>
      <h1 style={{ fontSize: 24, marginBottom: 6 }}>Portfolio Content Management System</h1>
      <p style={{ color: 'var(--mut)', fontSize: 13.5, marginBottom: 18 }}>
        All changes are persisted to Supabase PostgreSQL and immediately reflected on the public website.
      </p>

      {msg && <div className="alert ok">{msg}</div>}
      {error && <div className="alert bad">{error}</div>}

      <div className="tabs">
        {(
          [
            ['PROFILE', 'Profile & Intro'],
            ['EXPERIENCE', `Experience (${cms?.experiences.length || 0})`],
            ['EDUCATION', `Education (${cms?.education.length || 0})`],
            ['CERTS', `Certifications (${cms?.certs.length || 0})`],
            ['SKILLS', `Skills (${cms?.skillCategories.length || 0})`],
            ['ACHIEVEMENTS', `Achievements (${cms?.achievements.length || 0})`],
            ['PROJECTS', `Hobby Projects (${cms?.projects.length || 0})`],
            ['CONTACT', 'Contact & Social'],
            ['IMPORT', 'Legacy Import'],
          ] as Array<[CmsTab, string]>
        ).map(([k, lbl]) => (
          <button key={k} type="button" className={`tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>
            {lbl}
          </button>
        ))}
      </div>

      {/* PROFILE & SUMMARY */}
      {tab === 'PROFILE' && (
        <form
          className="card"
          onSubmit={async (e) => {
            e.preventDefault();
            setError('');
            await apiFetch('/api/admin/cms/profile', {
              method: 'POST',
              body: JSON.stringify({ ...profileForm, id: profileForm.id || undefined }),
            });
            setMsg('Profile & summary saved.');
            loadAll();
          }}
        >
          <h3 style={{ marginBottom: 12 }}>Personal Profile & Summary</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
            <div className="fld">
              <label>Full Name</label>
              <input required value={profileForm.full_name} onChange={(e) => setProfileForm({ ...profileForm, full_name: e.target.value })} />
            </div>
            <div className="fld">
              <label>Headline / Role</label>
              <input required value={profileForm.headline} onChange={(e) => setProfileForm({ ...profileForm, headline: e.target.value })} />
            </div>
            <div className="fld">
              <label>Location</label>
              <input value={profileForm.location} onChange={(e) => setProfileForm({ ...profileForm, location: e.target.value })} />
            </div>
            <div className="fld">
              <label>Projects Completed Count</label>
              <input
                type="number"
                min={0}
                value={profileForm.projects_completed_count}
                onChange={(e) => setProfileForm({ ...profileForm, projects_completed_count: Number(e.target.value) })}
              />
            </div>
          </div>
          <div className="fld">
            <label>Availability / Conditions Readout</label>
            <input
              value={profileForm.availability_status}
              onChange={(e) => setProfileForm({ ...profileForm, availability_status: e.target.value })}
            />
          </div>
          <div className="fld">
            <label>Professional Summary</label>
            <textarea
              required
              style={{ minHeight: 120 }}
              value={profileForm.summary_text}
              onChange={(e) => setProfileForm({ ...profileForm, summary_text: e.target.value })}
            />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, fontSize: 13.5 }}>
            <input
              type="checkbox"
              checked={profileForm.is_published}
              onChange={(e) => setProfileForm({ ...profileForm, is_published: e.target.checked })}
            />
            Published on public portfolio
          </label>
          <button type="submit" className="btn ok">Save Profile & Summary</button>
        </form>
      )}

      {/* EXPERIENCE */}
      {tab === 'EXPERIENCE' && cms && (
        <div>
          <button
            type="button"
            className="btn"
            style={{ marginBottom: 14 }}
            onClick={() =>
              setExpForm({
                company: '',
                role: '',
                start_date: '2025-01',
                end_date: '',
                is_published: true,
                responsibilitiesText: '',
                skillsText: '',
              })
            }
          >
            <Plus size={15} /> Add Work Experience
          </button>
          {expForm && (
            <form
              className="card"
              style={{ marginBottom: 16 }}
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/admin/cms/experience', {
                  method: 'POST',
                  body: JSON.stringify({
                    id: expForm.id,
                    company: expForm.company,
                    role: expForm.role,
                    start_date: expForm.start_date,
                    end_date: expForm.end_date.trim() ? expForm.end_date.trim() : null,
                    is_published: expForm.is_published,
                    responsibilities: expForm.responsibilitiesText.split('\n').map((s) => s.trim()).filter(Boolean),
                    skills: expForm.skillsText.split(',').map((s) => s.trim()).filter(Boolean),
                  }),
                });
                setExpForm(null);
                setMsg('Work experience saved.');
                loadAll();
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                <div className="fld"><label>Role</label><input required value={expForm.role} onChange={(e) => setExpForm({ ...expForm, role: e.target.value })} /></div>
                <div className="fld"><label>Company</label><input required value={expForm.company} onChange={(e) => setExpForm({ ...expForm, company: e.target.value })} /></div>
                <div className="fld"><label>Start Date (YYYY-MM)</label><input required pattern="\d{4}-\d{2}" value={expForm.start_date} onChange={(e) => setExpForm({ ...expForm, start_date: e.target.value })} /></div>
                <div className="fld"><label>End Date (YYYY-MM or blank = Present)</label><input pattern="(\d{4}-\d{2})?" value={expForm.end_date} onChange={(e) => setExpForm({ ...expForm, end_date: e.target.value })} /></div>
              </div>
              <div className="fld"><label>Responsibilities (one per line)</label><textarea value={expForm.responsibilitiesText} onChange={(e) => setExpForm({ ...expForm, responsibilitiesText: e.target.value })} /></div>
              <div className="fld"><label>Skills (comma-separated)</label><input value={expForm.skillsText} onChange={(e) => setExpForm({ ...expForm, skillsText: e.target.value })} /></div>
              <label style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                <input type="checkbox" checked={expForm.is_published} onChange={(e) => setExpForm({ ...expForm, is_published: e.target.checked })} /> Published
              </label>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="submit" className="btn ok">Save Experience</button>
                <button type="button" className="btn alt" onClick={() => setExpForm(null)}>Cancel</button>
              </div>
            </form>
          )}
          <div style={{ display: 'grid', gap: 10 }}>
            {cms.experiences.map((ex, i) => (
              <div key={ex.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <strong>{ex.role}</strong> · {ex.company}{' '}
                  <span className={`badge ${ex.is_published ? 'ok' : 'warn'}`}>{ex.is_published ? 'Published' : 'Draft'}</span>
                  <div className="mono" style={{ fontSize: 12, color: 'var(--mut)' }}>
                    {ex.start_date} → {ex.end_date || 'Present'} · {ex.responsibilities.length} responsibilities · {ex.skills.length} skills
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn alt sm" onClick={() => reorderList('work_experiences', cms.experiences.map((x) => x.id), i, -1)}><ArrowUp size={13} /></button>
                  <button type="button" className="btn alt sm" onClick={() => reorderList('work_experiences', cms.experiences.map((x) => x.id), i, 1)}><ArrowDown size={13} /></button>
                  <button
                    type="button"
                    className="btn alt sm"
                    onClick={() =>
                      setExpForm({
                        id: ex.id,
                        company: ex.company,
                        role: ex.role,
                        start_date: ex.start_date,
                        end_date: ex.end_date || '',
                        is_published: ex.is_published,
                        responsibilitiesText: ex.responsibilities.map((r) => r.description).join('\n'),
                        skillsText: ex.skills.map((s) => s.skill_name).join(', '),
                      })
                    }
                  >
                    Edit
                  </button>
                  <button type="button" className="btn bad sm" onClick={() => confirmDelete(`/api/admin/cms/experience/${ex.id}`, ex.role)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '24px 0 18px' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
            <div>
              <h3 style={{ fontSize: 17, marginBottom: 2 }}>Work Experience Project Pods</h3>
              <p className="mono" style={{ fontSize: 12, color: 'var(--mut)' }}>
                Shown under &quot;$ kubectl get pods -l app=projects -n work-experience&quot; (click pod to expand points &amp; version).
              </p>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() =>
                setWorkProjForm({
                  experience_id: '',
                  name: '',
                  version: '',
                  status: 'Running',
                  overviewGroups: [{ name: 'Overview', items: [{ key: '', value: '' }] }],
                  descriptionPointsText: '',
                  is_published: true,
                })
              }
            >
              <Plus size={15} /> Add Project Pod
            </button>
          </div>

          {workProjForm && (
            <form
              className="card"
              style={{ marginBottom: 16 }}
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  setError('');
                  await apiFetch('/api/admin/cms/work-project', {
                    method: 'POST',
                    body: JSON.stringify({
                      id: workProjForm.id,
                      experience_id: workProjForm.experience_id || null,
                      name: workProjForm.name,
                      version: workProjForm.version,
                      status: workProjForm.status || 'Running',
                      overview_items: workProjForm.overviewGroups.flatMap((grp) => {
                        const groupName = grp.name.trim().replace(/:+$/, '') || 'Overview';
                        return grp.items
                          .map((row) => ({
                            group: groupName,
                            key: row.key.trim(),
                            value: row.value.trim(),
                          }))
                          .filter((row) => row.key && row.value);
                      }),
                      description_points: workProjForm.descriptionPointsText
                        .split('\n')
                        .map((s) => s.trim())
                        .filter(Boolean),
                      is_published: workProjForm.is_published,
                    }),
                  });
                  setWorkProjForm(null);
                  setMsg('Work experience project pod saved.');
                  loadAll();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to save project pod.');
                }
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                <div className="fld">
                  <label>Pod / Project Name</label>
                  <input required placeholder="e.g. gemfire-platform-upgrade" value={workProjForm.name} onChange={(e) => setWorkProjForm({ ...workProjForm, name: e.target.value })} />
                </div>
                <div className="fld">
                  <label>Version Worked (comma-separated if multiple)</label>
                  <input placeholder="e.g. v9.15, v10.1" value={workProjForm.version} onChange={(e) => setWorkProjForm({ ...workProjForm, version: e.target.value })} />
                </div>
                <div className="fld">
                  <label>Status</label>
                  <input required placeholder="Running or Completed" value={workProjForm.status} onChange={(e) => setWorkProjForm({ ...workProjForm, status: e.target.value })} />
                </div>
                <div className="fld">
                  <label>Linked Role (optional)</label>
                  <select value={workProjForm.experience_id} onChange={(e) => setWorkProjForm({ ...workProjForm, experience_id: e.target.value })}>
                    <option value="">General / Unlinked</option>
                    {cms.experiences.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.role} · {ex.company}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="fld" style={{ padding: 12, border: '1px dashed var(--line)', borderRadius: 8, marginBottom: 12 }}>
                <label>Describe Pod Sections &amp; Key / Value Pairs (e.g. Overview, Infrastructure, Security)</label>
                <div style={{ display: 'grid', gap: 12, marginTop: 6 }}>
                  {workProjForm.overviewGroups.map((grp, gIdx) => {
                    const totalItems = workProjForm.overviewGroups.reduce((sum, g) => sum + g.items.length, 0);
                    const hasAnyValue = grp.items.some((r) => Boolean(r.key.trim() || r.value.trim()));
                    return (
                      <div
                        key={gIdx}
                        style={{
                          padding: 10,
                          border: '1px solid var(--line)',
                          borderRadius: 8,
                          background: 'rgba(125,145,190,.04)',
                        }}
                      >
                        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 1fr) auto auto auto', gap: 8, marginBottom: 10, alignItems: 'center' }}>
                          <input
                            placeholder="Group Name (e.g. Overview, Data_Management, Security)"
                            required={hasAnyValue}
                            maxLength={80}
                            value={grp.name}
                            onChange={(e) => {
                              const next = workProjForm.overviewGroups.map((item, j) =>
                                j === gIdx ? { ...item, name: e.target.value } : item
                              );
                              setWorkProjForm({ ...workProjForm, overviewGroups: next });
                            }}
                          />
                          <button
                            type="button"
                            className="btn alt sm"
                            disabled={gIdx === 0}
                            title="Move group up"
                            onClick={() => {
                              if (gIdx === 0) return;
                              const next = [...workProjForm.overviewGroups];
                              [next[gIdx - 1], next[gIdx]] = [next[gIdx], next[gIdx - 1]];
                              setWorkProjForm({ ...workProjForm, overviewGroups: next });
                            }}
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            type="button"
                            className="btn alt sm"
                            disabled={gIdx === workProjForm.overviewGroups.length - 1}
                            title="Move group down"
                            onClick={() => {
                              if (gIdx >= workProjForm.overviewGroups.length - 1) return;
                              const next = [...workProjForm.overviewGroups];
                              [next[gIdx + 1], next[gIdx]] = [next[gIdx], next[gIdx + 1]];
                              setWorkProjForm({ ...workProjForm, overviewGroups: next });
                            }}
                          >
                            <ArrowDown size={13} />
                          </button>
                          <button
                            type="button"
                            className="btn bad sm"
                            title="Remove group"
                            onClick={() => {
                              const next = workProjForm.overviewGroups.filter((_, j) => j !== gIdx);
                              setWorkProjForm({
                                ...workProjForm,
                                overviewGroups: next.length ? next : [{ name: 'Overview', items: [{ key: '', value: '' }] }],
                              });
                            }}
                          >
                            ✕
                          </button>
                        </div>

                        {grp.items.map((row, idx) => {
                          const hasPartial = Boolean(row.key.trim() || row.value.trim());
                          return (
                            <div
                              key={idx}
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'minmax(140px, 1fr) minmax(200px, 1.8fr) auto auto auto',
                                gap: 8,
                                marginBottom: 6,
                              }}
                            >
                              <input
                                placeholder="Key (e.g. Server_OS)"
                                required={hasPartial}
                                maxLength={100}
                                value={row.key}
                                onChange={(e) => {
                                  const next = workProjForm.overviewGroups.map((g, j) =>
                                    j === gIdx
                                      ? {
                                          ...g,
                                          items: g.items.map((it, k) => (k === idx ? { ...it, key: e.target.value } : it)),
                                        }
                                      : g
                                  );
                                  setWorkProjForm({ ...workProjForm, overviewGroups: next });
                                }}
                              />
                              <input
                                placeholder="Value (e.g. RHEL 8, 9)"
                                required={hasPartial}
                                maxLength={500}
                                value={row.value}
                                onChange={(e) => {
                                  const next = workProjForm.overviewGroups.map((g, j) =>
                                    j === gIdx
                                      ? {
                                          ...g,
                                          items: g.items.map((it, k) => (k === idx ? { ...it, value: e.target.value } : it)),
                                        }
                                      : g
                                  );
                                  setWorkProjForm({ ...workProjForm, overviewGroups: next });
                                }}
                              />
                              <button
                                type="button"
                                className="btn alt sm"
                                disabled={idx === 0}
                                title="Move field up"
                                onClick={() => {
                                  if (idx === 0) return;
                                  const next = workProjForm.overviewGroups.map((g, j) => {
                                    if (j !== gIdx) return g;
                                    const items = [...g.items];
                                    [items[idx - 1], items[idx]] = [items[idx], items[idx - 1]];
                                    return { ...g, items };
                                  });
                                  setWorkProjForm({ ...workProjForm, overviewGroups: next });
                                }}
                              >
                                <ArrowUp size={13} />
                              </button>
                              <button
                                type="button"
                                className="btn alt sm"
                                disabled={idx === grp.items.length - 1}
                                title="Move field down"
                                onClick={() => {
                                  if (idx >= grp.items.length - 1) return;
                                  const next = workProjForm.overviewGroups.map((g, j) => {
                                    if (j !== gIdx) return g;
                                    const items = [...g.items];
                                    [items[idx + 1], items[idx]] = [items[idx], items[idx + 1]];
                                    return { ...g, items };
                                  });
                                  setWorkProjForm({ ...workProjForm, overviewGroups: next });
                                }}
                              >
                                <ArrowDown size={13} />
                              </button>
                              <button
                                type="button"
                                className="btn bad sm"
                                title="Remove field"
                                onClick={() => {
                                  const next = workProjForm.overviewGroups.map((g, j) => {
                                    if (j !== gIdx) return g;
                                    const items = g.items.filter((_, k) => k !== idx);
                                    return { ...g, items: items.length ? items : [{ key: '', value: '' }] };
                                  });
                                  setWorkProjForm({ ...workProjForm, overviewGroups: next });
                                }}
                              >
                                ✕
                              </button>
                            </div>
                          );
                        })}

                        <button
                          type="button"
                          className="btn alt sm"
                          style={{ width: 'fit-content', marginTop: 4 }}
                          disabled={totalItems >= 60}
                          onClick={() => {
                            const next = workProjForm.overviewGroups.map((g, j) =>
                              j === gIdx ? { ...g, items: [...g.items, { key: '', value: '' }] } : g
                            );
                            setWorkProjForm({ ...workProjForm, overviewGroups: next });
                          }}
                        >
                          + Add Key / Value Pair
                        </button>
                      </div>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="btn alt sm"
                  style={{ width: 'fit-content', marginTop: 10 }}
                  onClick={() =>
                    setWorkProjForm({
                      ...workProjForm,
                      overviewGroups: [...workProjForm.overviewGroups, { name: '', items: [{ key: '', value: '' }] }],
                    })
                  }
                >
                  + Add Group
                </button>
              </div>
              <div className="fld">
                <label>Pod Events / Description Points (one per line)</label>
                <textarea
                  required
                  style={{ minHeight: 100 }}
                  placeholder="Zero-downtime rolling upgrades across production clusters&#10;Automated health checks and backup validation"
                  value={workProjForm.descriptionPointsText}
                  onChange={(e) => setWorkProjForm({ ...workProjForm, descriptionPointsText: e.target.value })}
                />
              </div>
              <label style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                <input type="checkbox" checked={workProjForm.is_published} onChange={(e) => setWorkProjForm({ ...workProjForm, is_published: e.target.checked })} /> Published
              </label>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="submit" className="btn ok">Save Project Pod</button>
                <button type="button" className="btn alt" onClick={() => setWorkProjForm(null)}>Cancel</button>
              </div>
            </form>
          )}

          <div style={{ display: 'grid', gap: 10 }}>
            {(cms.workProjects || []).map((wp, i, list) => {
              const linked = wp.experience_id ? cms.experiences.find((ex) => ex.id === wp.experience_id) : undefined;
              const groupNames = new Set((wp.overview_items || []).map((it) => (it.group || 'Overview').trim() || 'Overview'));
              return (
                <div key={wp.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <div>
                    <strong>{wp.name}</strong>{' '}
                    {wp.version && <span className="badge ok" style={{ marginRight: 4 }}>{wp.version}</span>}
                    <span className={`badge ${wp.is_published ? 'ok' : 'warn'}`}>{wp.is_published ? 'Published' : 'Draft'}</span>
                    <div className="mono" style={{ fontSize: 12, color: 'var(--mut)', marginTop: 2 }}>
                      Status: {wp.status} {linked ? `· ${linked.role} (${linked.company})` : ''} · {groupNames.size} group{groupNames.size === 1 ? '' : 's'} · {(wp.overview_items || []).length} fields · {(wp.description_points || []).length} events
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="btn alt sm" onClick={() => reorderList('work_experience_projects', list.map((x) => x.id), i, -1)}><ArrowUp size={13} /></button>
                    <button type="button" className="btn alt sm" onClick={() => reorderList('work_experience_projects', list.map((x) => x.id), i, 1)}><ArrowDown size={13} /></button>
                    <button
                      type="button"
                      className="btn alt sm"
                      onClick={() => {
                        const raw = Array.isArray(wp.overview_items) ? wp.overview_items : [];
                        const groups: Array<{ name: string; items: Array<{ key: string; value: string }> }> = [];
                        const byName = new Map<string, { name: string; items: Array<{ key: string; value: string }> }>();
                        for (const item of raw) {
                          const groupName = (item.group || 'Overview').trim().replace(/:+$/, '') || 'Overview';
                          let bucket = byName.get(groupName);
                          if (!bucket) {
                            bucket = { name: groupName, items: [] };
                            byName.set(groupName, bucket);
                            groups.push(bucket);
                          }
                          bucket.items.push({ key: item.key || '', value: item.value || '' });
                        }
                        setWorkProjForm({
                          id: wp.id,
                          experience_id: wp.experience_id || '',
                          name: wp.name,
                          version: wp.version || '',
                          status: wp.status || 'Running',
                          overviewGroups: groups.length > 0 ? groups : [{ name: 'Overview', items: [{ key: '', value: '' }] }],
                          descriptionPointsText: Array.isArray(wp.description_points) ? wp.description_points.join('\n') : '',
                          is_published: wp.is_published,
                        });
                      }}
                    >
                      Edit
                    </button>
                    <button type="button" className="btn bad sm" onClick={() => confirmDelete(`/api/admin/cms/work-project/${wp.id}`, wp.name)}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* EDUCATION */}
      {tab === 'EDUCATION' && cms && (
        <div>
          <button
            type="button"
            className="btn"
            style={{ marginBottom: 14 }}
            onClick={() => setEduForm({ level: '', institute: '', year_of_passing: '', marks: '-', is_published: true })}
          >
            <Plus size={15} /> Add Education
          </button>
          {eduForm && (
            <form
              className="card"
              style={{ marginBottom: 16 }}
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/admin/cms/education', { method: 'POST', body: JSON.stringify(eduForm) });
                setEduForm(null);
                setMsg('Education saved.');
                loadAll();
              }}
            >
              <div className="fld"><label>Degree / Level</label><input required value={eduForm.level} onChange={(e) => setEduForm({ ...eduForm, level: e.target.value })} /></div>
              <div className="fld"><label>Institute</label><input required value={eduForm.institute} onChange={(e) => setEduForm({ ...eduForm, institute: e.target.value })} /></div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="fld"><label>Years</label><input required value={eduForm.year_of_passing} onChange={(e) => setEduForm({ ...eduForm, year_of_passing: e.target.value })} /></div>
                <div className="fld"><label>Marks / CGPA</label><input value={eduForm.marks} onChange={(e) => setEduForm({ ...eduForm, marks: e.target.value })} /></div>
              </div>
              <label style={{ display: 'flex', gap: 8, marginBottom: 12 }}><input type="checkbox" checked={eduForm.is_published} onChange={(e) => setEduForm({ ...eduForm, is_published: e.target.checked })} /> Published</label>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="submit" className="btn ok">Save</button>
                <button type="button" className="btn alt" onClick={() => setEduForm(null)}>Cancel</button>
              </div>
            </form>
          )}
          <div style={{ display: 'grid', gap: 10 }}>
            {cms.education.map((ed, i) => (
              <div key={ed.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <strong>{ed.level}</strong> — {ed.institute}{' '}
                  <span className={`badge ${ed.is_published ? 'ok' : 'warn'}`}>{ed.is_published ? 'Published' : 'Draft'}</span>
                  <div className="mono" style={{ fontSize: 12, color: 'var(--mut)' }}>{ed.year_of_passing} · Marks: {ed.marks}</div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn alt sm" onClick={() => reorderList('education_records', cms.education.map((x) => x.id), i, -1)}><ArrowUp size={13} /></button>
                  <button type="button" className="btn alt sm" onClick={() => reorderList('education_records', cms.education.map((x) => x.id), i, 1)}><ArrowDown size={13} /></button>
                  <button type="button" className="btn alt sm" onClick={() => setEduForm(ed)}>Edit</button>
                  <button type="button" className="btn bad sm" onClick={() => confirmDelete(`/api/admin/cms/education/${ed.id}`, ed.level)}><Trash2 size={13} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* CERTIFICATIONS */}
      {tab === 'CERTS' && cms && (
        <div>
          <button
            type="button"
            className="btn"
            style={{ marginBottom: 14 }}
            onClick={() => setCertForm({ name: '', issuer: '', valid_from: '2025-01', valid_to: '', credential_url: '', is_published: true })}
          >
            <Plus size={15} /> Add Certification
          </button>
          {certForm && (
            <form
              className="card"
              style={{ marginBottom: 16 }}
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/admin/cms/certification', {
                  method: 'POST',
                  body: JSON.stringify({ ...certForm, valid_to: certForm.valid_to.trim() || null }),
                });
                setCertForm(null);
                setMsg('Certification saved.');
                loadAll();
              }}
            >
              <div className="fld"><label>Certification Name</label><input required value={certForm.name} onChange={(e) => setCertForm({ ...certForm, name: e.target.value })} /></div>
              <div className="fld"><label>Issuer</label><input required value={certForm.issuer} onChange={(e) => setCertForm({ ...certForm, issuer: e.target.value })} /></div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="fld"><label>Valid From (YYYY or YYYY-MM)</label><input required value={certForm.valid_from} onChange={(e) => setCertForm({ ...certForm, valid_from: e.target.value })} /></div>
                <div className="fld"><label>Valid To (blank = No expiry)</label><input value={certForm.valid_to} onChange={(e) => setCertForm({ ...certForm, valid_to: e.target.value })} /></div>
              </div>
              <div className="fld"><label>Verification URL</label><input type="url" value={certForm.credential_url} onChange={(e) => setCertForm({ ...certForm, credential_url: e.target.value })} /></div>
              <label style={{ display: 'flex', gap: 8, marginBottom: 12 }}><input type="checkbox" checked={certForm.is_published} onChange={(e) => setCertForm({ ...certForm, is_published: e.target.checked })} /> Published</label>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="submit" className="btn ok">Save</button>
                <button type="button" className="btn alt" onClick={() => setCertForm(null)}>Cancel</button>
              </div>
            </form>
          )}
          <div style={{ display: 'grid', gap: 10 }}>
            {cms.certs.map((c, i) => (
              <div key={c.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <strong>{c.name}</strong> · {c.issuer}{' '}
                  <span className={`badge ${c.is_published ? 'ok' : 'warn'}`}>{c.is_published ? 'Published' : 'Draft'}</span>
                  <div className="mono" style={{ fontSize: 12, color: 'var(--mut)' }}>{c.valid_from} → {c.valid_to || 'No expiry'}</div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn alt sm" onClick={() => reorderList('certifications', cms.certs.map((x) => x.id), i, -1)}><ArrowUp size={13} /></button>
                  <button type="button" className="btn alt sm" onClick={() => reorderList('certifications', cms.certs.map((x) => x.id), i, 1)}><ArrowDown size={13} /></button>
                  <button type="button" className="btn alt sm" onClick={() => setCertForm({ ...c, valid_to: c.valid_to || '' })}>Edit</button>
                  <button type="button" className="btn bad sm" onClick={() => confirmDelete(`/api/admin/cms/certification/${c.id}`, c.name)}><Trash2 size={13} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SKILLS */}
      {tab === 'SKILLS' && cms && (
        <div>
          <button
            type="button"
            className="btn"
            style={{ marginBottom: 14 }}
            onClick={() => setSkillCatForm({ name: '', icon_key: 'cloud', is_published: true, skillsText: '' })}
          >
            <Plus size={15} /> Add Skill Category
          </button>
          {skillCatForm && (
            <form
              className="card"
              style={{ marginBottom: 16 }}
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/admin/cms/skill-category', {
                  method: 'POST',
                  body: JSON.stringify({
                    id: skillCatForm.id,
                    name: skillCatForm.name,
                    icon_key: skillCatForm.icon_key,
                    is_published: skillCatForm.is_published,
                    skills: skillCatForm.skillsText.split(',').map((s) => s.trim()).filter(Boolean),
                  }),
                });
                setSkillCatForm(null);
                setMsg('Skill category saved.');
                loadAll();
              }}
            >
              <div className="fld"><label>Category Name</label><input required value={skillCatForm.name} onChange={(e) => setSkillCatForm({ ...skillCatForm, name: e.target.value })} /></div>
              <div className="fld"><label>Skills (comma-separated)</label><textarea required value={skillCatForm.skillsText} onChange={(e) => setSkillCatForm({ ...skillCatForm, skillsText: e.target.value })} /></div>
              <label style={{ display: 'flex', gap: 8, marginBottom: 12 }}><input type="checkbox" checked={skillCatForm.is_published} onChange={(e) => setSkillCatForm({ ...skillCatForm, is_published: e.target.checked })} /> Published</label>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="submit" className="btn ok">Save</button>
                <button type="button" className="btn alt" onClick={() => setSkillCatForm(null)}>Cancel</button>
              </div>
            </form>
          )}
          <div style={{ display: 'grid', gap: 10 }}>
            {cms.skillCategories.map((cat, i) => (
              <div key={cat.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <strong>{cat.name}</strong>{' '}
                  <span className={`badge ${cat.is_published ? 'ok' : 'warn'}`}>{cat.is_published ? 'Published' : 'Draft'}</span>
                  <div className="mono" style={{ fontSize: 12, color: 'var(--mut)' }}>{cat.skills.map((s) => s.name).join(', ')}</div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn alt sm" onClick={() => reorderList('skill_categories', cms.skillCategories.map((x) => x.id), i, -1)}><ArrowUp size={13} /></button>
                  <button type="button" className="btn alt sm" onClick={() => reorderList('skill_categories', cms.skillCategories.map((x) => x.id), i, 1)}><ArrowDown size={13} /></button>
                  <button
                    type="button"
                    className="btn alt sm"
                    onClick={() =>
                      setSkillCatForm({
                        id: cat.id,
                        name: cat.name,
                        icon_key: cat.icon_key,
                        is_published: cat.is_published,
                        skillsText: cat.skills.map((s) => s.name).join(', '),
                      })
                    }
                  >
                    Edit
                  </button>
                  <button type="button" className="btn bad sm" onClick={() => confirmDelete(`/api/admin/cms/skill-category/${cat.id}`, cat.name)}><Trash2 size={13} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ACHIEVEMENTS */}
      {tab === 'ACHIEVEMENTS' && cms && (
        <div>
          <button
            type="button"
            className="btn"
            style={{ marginBottom: 14 }}
            onClick={() => setAchForm({ title: '', completions: '1/1', description: '', image_url: '', proof_url: '', is_published: true })}
          >
            <Plus size={15} /> Add Achievement
          </button>
          {achForm && (
            <form
              className="card"
              style={{ marginBottom: 16 }}
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  setError('');
                  await apiFetch('/api/admin/cms/achievement', { method: 'POST', body: JSON.stringify(achForm) });
                  setAchForm(null);
                  setMsg('Achievement saved.');
                  loadAll();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to save achievement.');
                }
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
                <div className="fld"><label>Title</label><input required value={achForm.title} onChange={(e) => setAchForm({ ...achForm, title: e.target.value })} /></div>
                <div className="fld"><label>Completions (e.g. 1/1, 5/5)</label><input required maxLength={32} placeholder="1/1" value={achForm.completions} onChange={(e) => setAchForm({ ...achForm, completions: e.target.value })} /></div>
              </div>
              <div className="fld"><label>Description</label><textarea required value={achForm.description} onChange={(e) => setAchForm({ ...achForm, description: e.target.value })} /></div>
              <div className="fld">
                <label>Image URL or Upload to Supabase Storage</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input value={achForm.image_url} onChange={(e) => setAchForm({ ...achForm, image_url: e.target.value })} />
                  <label className="btn alt sm" style={{ cursor: 'pointer' }}>
                    <Upload size={14} /> Upload
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) uploadImage(f, 'achievements', (url) => setAchForm((p) => (p ? { ...p, image_url: url } : p)));
                      }}
                    />
                  </label>
                </div>
              </div>
              <div className="fld"><label>Proof URL</label><input type="url" value={achForm.proof_url} onChange={(e) => setAchForm({ ...achForm, proof_url: e.target.value })} /></div>
              <label style={{ display: 'flex', gap: 8, marginBottom: 12 }}><input type="checkbox" checked={achForm.is_published} onChange={(e) => setAchForm({ ...achForm, is_published: e.target.checked })} /> Published</label>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="submit" className="btn ok">Save</button>
                <button type="button" className="btn alt" onClick={() => setAchForm(null)}>Cancel</button>
              </div>
            </form>
          )}
          <div style={{ display: 'grid', gap: 10 }}>
            {cms.achievements.map((a, i) => (
              <div key={a.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <strong>{a.title}</strong>{' '}
                  <span className="badge ok" style={{ marginRight: 4 }}>{a.completions || '1/1'}</span>
                  <span className={`badge ${a.is_published ? 'ok' : 'warn'}`}>{a.is_published ? 'Published' : 'Draft'}</span>
                  <div style={{ fontSize: 13, color: 'var(--mut)' }}>{a.description}</div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn alt sm" onClick={() => reorderList('achievements', cms.achievements.map((x) => x.id), i, -1)}><ArrowUp size={13} /></button>
                  <button type="button" className="btn alt sm" onClick={() => reorderList('achievements', cms.achievements.map((x) => x.id), i, 1)}><ArrowDown size={13} /></button>
                  <button type="button" className="btn alt sm" onClick={() => setAchForm({ ...a, completions: a.completions || '1/1' })}>Edit</button>
                  <button type="button" className="btn bad sm" onClick={() => confirmDelete(`/api/admin/cms/achievement/${a.id}`, a.title)}><Trash2 size={13} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* PROJECTS */}
      {tab === 'PROJECTS' && cms && (
        <div>
          <button
            type="button"
            className="btn"
            style={{ marginBottom: 14 }}
            onClick={() =>
              setProjForm({
                title: '',
                description: '',
                image_url: '',
                status_label: 'Running',
                is_published: true,
                techText: '',
                links: [],
              })
            }
          >
            <Plus size={15} /> Add Hobby Project
          </button>
          {projForm && (
            <form
              className="card"
              style={{ marginBottom: 16 }}
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/admin/cms/project', {
                  method: 'POST',
                  body: JSON.stringify({
                    id: projForm.id,
                    title: projForm.title,
                    description: projForm.description,
                    image_url: projForm.image_url,
                    status_label: projForm.status_label,
                    is_published: projForm.is_published,
                    technologies: projForm.techText.split(',').map((s) => s.trim()).filter(Boolean),
                    links: projForm.links.filter((l) => l.label && l.url),
                  }),
                });
                setProjForm(null);
                setMsg('Hobby project saved.');
                loadAll();
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
                <div className="fld"><label>Project Title</label><input required value={projForm.title} onChange={(e) => setProjForm({ ...projForm, title: e.target.value })} /></div>
                <div className="fld"><label>Pod Status Label</label><input value={projForm.status_label} onChange={(e) => setProjForm({ ...projForm, status_label: e.target.value })} /></div>
              </div>
              <div className="fld"><label>Description</label><textarea required value={projForm.description} onChange={(e) => setProjForm({ ...projForm, description: e.target.value })} /></div>
              <div className="fld"><label>Technologies (comma-separated)</label><input value={projForm.techText} onChange={(e) => setProjForm({ ...projForm, techText: e.target.value })} /></div>
              <div className="fld">
                <label>Screenshot / Preview Image</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input value={projForm.image_url} onChange={(e) => setProjForm({ ...projForm, image_url: e.target.value })} />
                  <label className="btn alt sm" style={{ cursor: 'pointer' }}>
                    <Upload size={14} /> Upload
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) uploadImage(f, 'projects', (url) => setProjForm((p) => (p ? { ...p, image_url: url } : p)));
                      }}
                    />
                  </label>
                </div>
              </div>
              <div className="fld">
                <label>Project Links / Endpoints</label>
                {projForm.links.map((l, idx) => (
                  <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 2fr auto', gap: 8, marginBottom: 6 }}>
                    <input placeholder="Label (e.g., GitHub)" value={l.label} onChange={(e) => {
                      const next = [...projForm.links];
                      next[idx].label = e.target.value;
                      setProjForm({ ...projForm, links: next });
                    }} />
                    <input placeholder="https://..." value={l.url} onChange={(e) => {
                      const next = [...projForm.links];
                      next[idx].url = e.target.value;
                      setProjForm({ ...projForm, links: next });
                    }} />
                    <button type="button" className="btn bad sm" onClick={() => setProjForm({ ...projForm, links: projForm.links.filter((_, j) => j !== idx) })}>✕</button>
                  </div>
                ))}
                <button type="button" className="btn alt sm" style={{ width: 'fit-content' }} onClick={() => setProjForm({ ...projForm, links: [...projForm.links, { label: '', url: '' }] })}>
                  + Add Link
                </button>
              </div>
              <label style={{ display: 'flex', gap: 8, marginBottom: 12 }}><input type="checkbox" checked={projForm.is_published} onChange={(e) => setProjForm({ ...projForm, is_published: e.target.checked })} /> Published</label>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="submit" className="btn ok">Save Hobby Project</button>
                <button type="button" className="btn alt" onClick={() => setProjForm(null)}>Cancel</button>
              </div>
            </form>
          )}
          <div style={{ display: 'grid', gap: 10 }}>
            {cms.projects.map((p, i) => (
              <div key={p.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <strong>{p.title}</strong>{' '}
                  <span className={`badge ${p.is_published ? 'ok' : 'warn'}`}>{p.is_published ? 'Published' : 'Draft'}</span>
                  <div style={{ fontSize: 13, color: 'var(--mut)' }}>{p.description}</div>
                  <div className="mono" style={{ fontSize: 11.5, color: 'var(--dock)', marginTop: 4 }}>
                    {p.technologies.map((t) => t.name).join(' · ')}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn alt sm" onClick={() => reorderList('projects', cms.projects.map((x) => x.id), i, -1)}><ArrowUp size={13} /></button>
                  <button type="button" className="btn alt sm" onClick={() => reorderList('projects', cms.projects.map((x) => x.id), i, 1)}><ArrowDown size={13} /></button>
                  <button
                    type="button"
                    className="btn alt sm"
                    onClick={() =>
                      setProjForm({
                        id: p.id,
                        title: p.title,
                        description: p.description,
                        image_url: p.image_url,
                        status_label: p.status_label,
                        is_published: p.is_published,
                        techText: p.technologies.map((t) => t.name).join(', '),
                        links: p.links.map((l) => ({ label: l.label, url: l.url })),
                      })
                    }
                  >
                    Edit
                  </button>
                  <button type="button" className="btn bad sm" onClick={() => confirmDelete(`/api/admin/cms/project/${p.id}`, p.title)}><Trash2 size={13} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* CONTACT & SOCIAL */}
      {tab === 'CONTACT' && cms && (
        <div style={{ display: 'grid', gap: 18 }}>
          <form
            className="card"
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch('/api/admin/cms/contact', {
                method: 'POST',
                body: JSON.stringify({ ...contactForm, id: contactForm.id || undefined }),
              });
              setMsg('Contact details saved.');
              loadAll();
            }}
          >
            <h3 style={{ marginBottom: 12 }}>Primary Contact Information</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <div className="fld"><label>Email</label><input type="email" required value={contactForm.email} onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })} /></div>
              <div className="fld"><label>Phone</label><input value={contactForm.phone} onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })} /></div>
              <div className="fld"><label>Location</label><input value={contactForm.location} onChange={(e) => setContactForm({ ...contactForm, location: e.target.value })} /></div>
              <div className="fld"><label>WhatsApp URL</label><input type="url" value={contactForm.whatsapp_url} onChange={(e) => setContactForm({ ...contactForm, whatsapp_url: e.target.value })} /></div>
              <div className="fld"><label>Instagram URL</label><input type="url" value={contactForm.instagram_url} onChange={(e) => setContactForm({ ...contactForm, instagram_url: e.target.value })} /></div>
            </div>
            <button type="submit" className="btn ok">Save Contact Info</button>
          </form>

          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3>Social Media Links</h3>
              <button type="button" className="btn sm" onClick={() => setSocialForm({ platform: '', label: '', url: '', is_published: true })}>
                <Plus size={14} /> Add Link
              </button>
            </div>
            {socialForm && (
              <form
                style={{ marginBottom: 14, paddingBottom: 14, borderBottom: '1px dashed var(--line)' }}
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiFetch('/api/admin/cms/social', { method: 'POST', body: JSON.stringify(socialForm) });
                  setSocialForm(null);
                  setMsg('Social link saved.');
                  loadAll();
                }}
              >
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 2fr', gap: 10 }}>
                  <div className="fld"><label>Platform</label><input required placeholder="linkedin" value={socialForm.platform} onChange={(e) => setSocialForm({ ...socialForm, platform: e.target.value })} /></div>
                  <div className="fld"><label>Display Label</label><input required placeholder="github.com/..." value={socialForm.label} onChange={(e) => setSocialForm({ ...socialForm, label: e.target.value })} /></div>
                  <div className="fld"><label>URL</label><input type="url" required placeholder="https://..." value={socialForm.url} onChange={(e) => setSocialForm({ ...socialForm, url: e.target.value })} /></div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="submit" className="btn ok sm">Save Link</button>
                  <button type="button" className="btn alt sm" onClick={() => setSocialForm(null)}>Cancel</button>
                </div>
              </form>
            )}
            {cms.socialLinks.map((s) => (
              <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px dashed var(--line)' }}>
                <div>
                  <strong className="mono">{s.platform}</strong> — {s.label} (<a href={s.url} target="_blank" rel="noreferrer">{s.url}</a>)
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn alt sm" onClick={() => setSocialForm(s)}>Edit</button>
                  <button type="button" className="btn bad sm" onClick={() => confirmDelete(`/api/admin/cms/social/${s.id}`, s.platform)}><Trash2 size={13} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ONE-TIME ADMIN-APPROVED LEGACY IMPORT */}
      {tab === 'IMPORT' && (
        <div className="card">
          <h3 style={{ marginBottom: 8 }}>Optional One-Time Legacy Portfolio Import</h3>
          <p style={{ color: 'var(--mut)', fontSize: 13.5, marginBottom: 14 }}>
            This utility never runs automatically. Preview your original static portfolio snapshot, review the records, and explicitly approve transferring them into Supabase.
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
            <button
              type="button"
              className="btn"
              onClick={async () => {
                setError('');
                const data = await apiFetch<{
                  alreadyImported: boolean;
                  existingProfileCount: number;
                  snapshot: Record<string, unknown>;
                }>('/api/admin/cms/import-legacy/preview');
                setLegacyPreview(data);
              }}
            >
              Load Legacy Snapshot Preview
            </button>
            {legacyPreview && (
              <button
                type="button"
                className="btn ok"
                disabled={legacyPreview.alreadyImported}
                onClick={async () => {
                  if (!window.confirm('Import all reviewed legacy portfolio records into Supabase now?')) return;
                  await apiFetch('/api/admin/cms/import-legacy/execute', {
                    method: 'POST',
                    body: JSON.stringify({}),
                  });
                  setMsg('Legacy portfolio imported into Supabase! All sections are now live from database.');
                  setLegacyPreview(null);
                  loadAll();
                }}
              >
                {legacyPreview.alreadyImported ? 'Already Imported' : 'Approve & Import to Supabase'}
              </button>
            )}
          </div>
          {legacyPreview && (
            <div>
              {legacyPreview.alreadyImported && (
                <div className="alert warn">One-time import was already completed for this database.</div>
              )}
              <pre
                className="mono"
                style={{
                  background: 'var(--chip)',
                  padding: 14,
                  borderRadius: 10,
                  maxHeight: 420,
                  overflow: 'auto',
                  fontSize: 12,
                }}
              >
                {JSON.stringify(legacyPreview.snapshot, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
