import React, { useEffect, useState } from 'react';
import { apiFetch } from '../api';

export function SettingsPage() {
  const [websiteConfig, setWebsiteConfig] = useState({
    site_title: 'Portfolio · Sr. DevOps Engineer',
    site_description: 'Cloud Infrastructure & Platform Engineering Portfolio',
    brand_prompt_text: '~/PORTFOLIO $',
    hero_status_label: 'deployment/portfolio · Running',
    contact_subtitle: 'Open to senior DevOps and platform roles.',
    footer_text: 'Powered by Supabase, Resend & Server-Side AI',
    default_theme: 'dark' as 'dark' | 'light',
  });
  const [resumeConfig, setResumeConfig] = useState({
    filename_prefix: 'Resume',
    header_note: '',
    ats_footer: '',
    include_sections: {
      summary: true,
      skills: true,
      experience: true,
      projects: true,
      education: true,
      certifications: true,
      achievements: true,
    },
  });
  const [fallbackLinks, setFallbackLinks] = useState({ whatsappUrl: '', instagramUrl: '' });
  const [admins, setAdmins] = useState<Array<{ id: string; email: string; role: string; is_active: boolean; last_login_at: string | null }>>([]);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<{
      websiteConfig: typeof websiteConfig | null;
      resumeConfig: typeof resumeConfig | null;
      fallbackLinks: typeof fallbackLinks;
      admins: typeof admins;
    }>('/api/admin/settings')
      .then((res) => {
        if (res.websiteConfig) setWebsiteConfig(res.websiteConfig);
        if (res.resumeConfig) setResumeConfig(res.resumeConfig);
        if (res.fallbackLinks) setFallbackLinks(res.fallbackLinks);
        setAdmins(res.admins || []);
      })
      .catch((e) => setError(e.message));
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMsg('');
    await apiFetch('/api/admin/settings', {
      method: 'POST',
      body: JSON.stringify({ websiteConfig, resumeConfig, fallbackLinks }),
    });
    setMsg('Application settings saved.');
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, marginBottom: 6 }}>Application Settings</h1>
      <p style={{ color: 'var(--mut)', fontSize: 13.5, marginBottom: 18 }}>
        Configure public website metadata, ATS resume sections, and 5-minute escalation fallback links.
      </p>

      {msg && <div className="alert ok">{msg}</div>}
      {error && <div className="alert bad">{error}</div>}

      <form onSubmit={save} style={{ display: 'grid', gap: 18 }}>
        <div className="card">
          <h3 style={{ marginBottom: 12 }}>Website Configuration</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
            <div className="fld"><label>Site Title</label><input required value={websiteConfig.site_title} onChange={(e) => setWebsiteConfig({ ...websiteConfig, site_title: e.target.value })} /></div>
            <div className="fld"><label>Nav Terminal Prompt</label><input required value={websiteConfig.brand_prompt_text} onChange={(e) => setWebsiteConfig({ ...websiteConfig, brand_prompt_text: e.target.value })} /></div>
            <div className="fld"><label>Hero Status Label</label><input required value={websiteConfig.hero_status_label} onChange={(e) => setWebsiteConfig({ ...websiteConfig, hero_status_label: e.target.value })} /></div>
            <div className="fld">
              <label>Default Theme</label>
              <select value={websiteConfig.default_theme} onChange={(e) => setWebsiteConfig({ ...websiteConfig, default_theme: e.target.value as 'dark' | 'light' })}>
                <option value="dark">dark</option>
                <option value="light">light</option>
              </select>
            </div>
          </div>
          <div className="fld"><label>Meta Description</label><input value={websiteConfig.site_description} onChange={(e) => setWebsiteConfig({ ...websiteConfig, site_description: e.target.value })} /></div>
          <div className="fld"><label>Contact Subtitle</label><input value={websiteConfig.contact_subtitle} onChange={(e) => setWebsiteConfig({ ...websiteConfig, contact_subtitle: e.target.value })} /></div>
          <div className="fld"><label>Footer Text</label><input value={websiteConfig.footer_text} onChange={(e) => setWebsiteConfig({ ...websiteConfig, footer_text: e.target.value })} /></div>
        </div>

        <div className="card">
          <h3 style={{ marginBottom: 12 }}>ATS Resume PDF Configuration</h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="fld"><label>PDF Filename Prefix</label><input required value={resumeConfig.filename_prefix} onChange={(e) => setResumeConfig({ ...resumeConfig, filename_prefix: e.target.value })} /></div>
            <div className="fld"><label>Optional Header Note</label><input value={resumeConfig.header_note} onChange={(e) => setResumeConfig({ ...resumeConfig, header_note: e.target.value })} /></div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 6 }}>
            {Object.entries(resumeConfig.include_sections).map(([k, val]) => (
              <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={val}
                  onChange={(e) =>
                    setResumeConfig({
                      ...resumeConfig,
                      include_sections: { ...resumeConfig.include_sections, [k]: e.target.checked },
                    })
                  }
                />
                {k}
              </label>
            ))}
          </div>
        </div>

        <div className="card">
          <h3 style={{ marginBottom: 12 }}>5-Minute Escalation Timeout Contact Links</h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="fld"><label>WhatsApp URL</label><input type="url" placeholder="https://wa.me/91..." value={fallbackLinks.whatsappUrl} onChange={(e) => setFallbackLinks({ ...fallbackLinks, whatsappUrl: e.target.value })} /></div>
            <div className="fld"><label>Instagram URL</label><input type="url" placeholder="https://instagram.com/..." value={fallbackLinks.instagramUrl} onChange={(e) => setFallbackLinks({ ...fallbackLinks, instagramUrl: e.target.value })} /></div>
          </div>
        </div>

        <button type="submit" className="btn ok" style={{ width: 'fit-content' }}>Save All Settings</button>
      </form>

      <div className="card" style={{ marginTop: 20 }}>
        <h3 style={{ marginBottom: 10 }}>Registered Administrators (Backed by Server Allowlist)</h3>
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr><th>Email</th><th>Role</th><th>Status</th><th>Last Login</th></tr>
            </thead>
            <tbody>
              {admins.map((a) => (
                <tr key={a.id}>
                  <td className="mono">{a.email}</td>
                  <td><span className="badge">{a.role}</span></td>
                  <td><span className={`badge ${a.is_active ? 'ok' : 'bad'}`}>{a.is_active ? 'Active' : 'Disabled'}</span></td>
                  <td className="mono" style={{ fontSize: 12 }}>{a.last_login_at ? new Date(a.last_login_at).toLocaleString() : 'Never'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
