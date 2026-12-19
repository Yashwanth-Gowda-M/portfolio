import React, { useEffect, useState } from 'react';
import { Clock, Copy, Download, KeyRound, RefreshCw, ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react';
import { apiFetch } from '../api';

interface MfaState {
  enabled: boolean;
  enrolledAt: string | null;
  backupCodesRemaining: number;
  issuer: string;
  schemaReady: boolean;
  encryptionReady: boolean;
}

export function SettingsPage() {
  const [websiteConfig, setWebsiteConfig] = useState({
    site_title: 'Portfolio · Sr. DevOps Engineer',
    site_description: 'Cloud Infrastructure & Platform Engineering Portfolio',
    brand_prompt_text: '~/PORTFOLIO $',
    hero_status_label: 'deployment/portfolio · Running',
    contact_subtitle: 'Open to senior DevOps and platform roles.',
    footer_text: 'Powered by Supabase & Resend',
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
  const [admins, setAdmins] = useState<
    Array<{ id: string; email: string; role: string; is_active: boolean; last_login_at: string | null; mfa_enabled?: boolean }>
  >([]);
  const [mfa, setMfa] = useState<MfaState>({
    enabled: false,
    enrolledAt: null,
    backupCodesRemaining: 0,
    issuer: 'Portfolio Control Plane',
    schemaReady: true,
    encryptionReady: true,
  });

  // MFA enrollment & management UI state
  const [issuerInput, setIssuerInput] = useState('');
  const [enrollData, setEnrollData] = useState<{
    enrollToken: string;
    qrCodeUrl: string;
    manualSecret: string;
    issuer: string;
  } | null>(null);
  const [enrollCode, setEnrollCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [mfaAction, setMfaAction] = useState<'NONE' | 'REGEN' | 'DISABLE'>('NONE');
  const [actionCode, setActionCode] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaMsg, setMfaMsg] = useState('');
  const [mfaErr, setMfaErr] = useState('');

  const [idleTimeoutMinutes, setIdleTimeoutMinutes] = useState<number>(10);
  const [idleTimeoutSchemaReady, setIdleTimeoutSchemaReady] = useState<boolean>(true);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  async function loadSettings() {
    const res = await apiFetch<{
      websiteConfig: typeof websiteConfig | null;
      resumeConfig: typeof resumeConfig | null;
      admins: typeof admins;
      mfa?: MfaState;
      adminIdleTimeoutMinutes?: number;
      idleTimeoutSchemaReady?: boolean;
    }>('/api/admin/settings');
    if (res.websiteConfig) setWebsiteConfig(res.websiteConfig);
    if (res.resumeConfig) setResumeConfig(res.resumeConfig);
    setAdmins(res.admins || []);
    if (typeof res.adminIdleTimeoutMinutes === 'number' && res.adminIdleTimeoutMinutes >= 1) {
      setIdleTimeoutMinutes(res.adminIdleTimeoutMinutes);
    }
    if (typeof res.idleTimeoutSchemaReady === 'boolean') {
      setIdleTimeoutSchemaReady(res.idleTimeoutSchemaReady);
    }
    if (res.mfa) {
      setMfa(res.mfa);
      setIssuerInput((prev) => prev || res.mfa?.issuer || 'Portfolio Control Plane');
    }
  }

  useEffect(() => {
    loadSettings().catch((e) => setError(e.message));
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMsg('');
    const normalizedMinutes = Math.min(1440, Math.max(1, Math.round(Number(idleTimeoutMinutes) || 10)));
    setIdleTimeoutMinutes(normalizedMinutes);
    try {
      const res = await apiFetch<{
        ok: boolean;
        idleTimeoutSaved?: boolean;
        idleTimeoutSchemaReady?: boolean;
        adminIdleTimeoutMinutes?: number;
      }>('/api/admin/settings', {
        method: 'POST',
        body: JSON.stringify({
          websiteConfig,
          resumeConfig,
          adminIdleTimeoutMinutes: normalizedMinutes,
        }),
      });
      if (typeof res.idleTimeoutSchemaReady === 'boolean') {
        setIdleTimeoutSchemaReady(res.idleTimeoutSchemaReady);
      }
      if (res.idleTimeoutSaved && typeof res.adminIdleTimeoutMinutes === 'number') {
        setIdleTimeoutMinutes(res.adminIdleTimeoutMinutes);
        window.dispatchEvent(
          new CustomEvent('admin-idle-timeout-updated', {
            detail: res.adminIdleTimeoutMinutes * 60,
          })
        );
        setMsg(`Application settings saved. Admin idle logout set to ${res.adminIdleTimeoutMinutes} minute${res.adminIdleTimeoutMinutes === 1 ? '' : 's'}.`);
      } else if (res.idleTimeoutSchemaReady === false) {
        setMsg('Website & resume settings saved. Run supabase/migrations/010_admin_session_idle_timeout.sql to persist custom session expiry.');
      } else {
        setMsg('Application settings saved.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    }
  }

  async function startMfaEnrollment() {
    setMfaErr('');
    setMfaMsg('');
    setMfaBusy(true);
    try {
      const res = await apiFetch<{
        enrollToken: string;
        qrCodeUrl: string;
        manualSecret: string;
        issuer: string;
      }>('/api/admin/settings/mfa/enroll/start', {
        method: 'POST',
        body: JSON.stringify({ issuer: issuerInput.trim() }),
      });
      setEnrollData(res);
      setEnrollCode('');
      setBackupCodes([]);
    } catch (err) {
      setMfaErr(err instanceof Error ? err.message : 'Unable to start MFA enrollment.');
    } finally {
      setMfaBusy(false);
    }
  }

  async function confirmMfaEnrollment(e: React.FormEvent) {
    e.preventDefault();
    if (!enrollData) return;
    setMfaErr('');
    setMfaMsg('');
    setMfaBusy(true);
    try {
      const res = await apiFetch<{
        backupCodes: string[];
        mfa: { enabled: boolean; enrolledAt: string; backupCodesRemaining: number };
      }>('/api/admin/settings/mfa/enroll/confirm', {
        method: 'POST',
        body: JSON.stringify({ enrollToken: enrollData.enrollToken, code: enrollCode.trim() }),
      });
      setEnrollData(null);
      setEnrollCode('');
      setBackupCodes(res.backupCodes || []);
      setMfaMsg('Authenticator MFA is now enabled. Save your one-time backup codes below.');
      await loadSettings();
    } catch (err) {
      setMfaErr(err instanceof Error ? err.message : 'Failed to verify authenticator code.');
    } finally {
      setMfaBusy(false);
    }
  }

  async function handleRegenerateBackupCodes(e: React.FormEvent) {
    e.preventDefault();
    setMfaErr('');
    setMfaMsg('');
    setMfaBusy(true);
    try {
      const res = await apiFetch<{ backupCodes: string[]; backupCodesRemaining: number }>(
        '/api/admin/settings/mfa/regenerate-backup-codes',
        {
          method: 'POST',
          body: JSON.stringify({ code: actionCode.trim() }),
        }
      );
      setBackupCodes(res.backupCodes || []);
      setMfaAction('NONE');
      setActionCode('');
      setMfaMsg('New backup recovery codes generated. Previous backup codes are invalidated.');
      await loadSettings();
    } catch (err) {
      setMfaErr(err instanceof Error ? err.message : 'Failed to regenerate backup codes.');
    } finally {
      setMfaBusy(false);
    }
  }

  async function handleDisableMfa(e: React.FormEvent) {
    e.preventDefault();
    setMfaErr('');
    setMfaMsg('');
    setMfaBusy(true);
    try {
      await apiFetch('/api/admin/settings/mfa/disable', {
        method: 'POST',
        body: JSON.stringify({ code: actionCode.trim() }),
      });
      setMfaAction('NONE');
      setActionCode('');
      setBackupCodes([]);
      setMfaMsg('Authenticator MFA has been disabled for your administrator account.');
      await loadSettings();
    } catch (err) {
      setMfaErr(err instanceof Error ? err.message : 'Failed to disable MFA.');
    } finally {
      setMfaBusy(false);
    }
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMfaMsg(`${label} copied to clipboard.`);
    } catch {
      setMfaErr('Clipboard copy failed. Please copy the value manually.');
    }
  }

  function downloadBackupCodes() {
    const content = [
      'Portfolio Admin Portal - One-Time MFA Backup Recovery Codes',
      `Generated: ${new Date().toISOString()}`,
      '',
      ...backupCodes,
      '',
      'Each code can only be used once.',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'admin-mfa-backup-codes.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, marginBottom: 6 }}>Application Settings</h1>
      <p style={{ color: 'var(--mut)', fontSize: 13.5, marginBottom: 18 }}>
        Configure public website metadata, ATS resume sections, and administrator multi-factor authentication.
      </p>

      {msg && <div className="alert ok">{msg}</div>}
      {error && <div className="alert bad">{error}</div>}

      <div className="card" style={{ marginBottom: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <ShieldCheck size={20} color={mfa.enabled ? 'var(--ok)' : 'var(--warn)'} />
            <h3 style={{ margin: 0 }}>Administrator Multi-Factor Authentication (TOTP)</h3>
          </div>
          <span className={`badge ${mfa.enabled ? 'ok' : 'warn'}`}>
            {mfa.enabled ? 'Enabled' : 'Not Enabled'}
          </span>
        </div>

        <p style={{ color: 'var(--mut)', fontSize: 13.5, marginBottom: 14 }}>
          Require a 6-digit authenticator app code (Google Authenticator, 1Password, Authy, etc.) after email OTP sign-in. Configured directly here without extra server environment variables.
        </p>

        {!mfa.schemaReady && (
          <div className="alert warn">
            <ShieldAlert size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            Run <code className="mono">supabase/migrations/005_admin_mfa.sql</code> in your Supabase SQL Editor before enrolling MFA.
          </div>
        )}

        {mfaMsg && <div className="alert ok">{mfaMsg}</div>}
        {mfaErr && <div className="alert bad">{mfaErr}</div>}

        {backupCodes.length > 0 && (
          <div style={{ padding: 14, borderRadius: 10, border: '1px solid var(--ok)', background: 'rgba(63, 214, 138, 0.08)', marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
              <strong style={{ fontSize: 14 }}>Save Your One-Time Backup Recovery Codes</strong>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn alt sm" onClick={() => copyText(backupCodes.join('\n'), 'Backup codes')}>
                  <Copy size={13} /> Copy All
                </button>
                <button type="button" className="btn alt sm" onClick={downloadBackupCodes}>
                  <Download size={13} /> Download .txt
                </button>
                <button type="button" className="btn alt sm" onClick={() => setBackupCodes([])}>
                  Dismiss
                </button>
              </div>
            </div>
            <p style={{ color: 'var(--mut)', fontSize: 12.5, marginBottom: 10 }}>
              Store these codes safely. They are shown only once and each code can recover access once if you lose your authenticator device.
            </p>
            <div className="backup-grid">
              {backupCodes.map((code) => (
                <div key={code} className="backup-code">{code}</div>
              ))}
            </div>
          </div>
        )}

        {!mfa.enabled && !enrollData && (
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
            <div className="fld" style={{ marginBottom: 0, minWidth: 240, flex: '1 1 260px', maxWidth: 380 }}>
              <label htmlFor="mfaIssuer">Authenticator Label (Issuer)</label>
              <input
                id="mfaIssuer"
                value={issuerInput}
                onChange={(e) => setIssuerInput(e.target.value)}
                placeholder="Portfolio Control Plane"
                maxLength={80}
              />
            </div>
            <button
              type="button"
              className="btn"
              disabled={mfaBusy || !mfa.schemaReady || !mfa.encryptionReady}
              onClick={startMfaEnrollment}
            >
              <ShieldCheck size={15} /> {mfaBusy ? 'Preparing QR Code…' : 'Enable Authenticator MFA'}
            </button>
          </div>
        )}

        {!mfa.enabled && enrollData && (
          <div className="adm-mfa-qr">
            <div className="mfa-qr-wrap">
              <img src={enrollData.qrCodeUrl} alt="Authenticator QR Code" width={190} height={190} />
            </div>
            <div style={{ minWidth: 0, width: '100%' }}>
              <p style={{ fontSize: 13.5, marginBottom: 10 }}>
                1. Scan this QR code with your authenticator app (issuer: <strong className="mono">{enrollData.issuer}</strong>).
              </p>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                <span className="mono" style={{ fontSize: 12.5, padding: '6px 10px', borderRadius: 6, background: 'var(--chip)', border: '1px solid var(--line)', wordBreak: 'break-all' }}>
                  {enrollData.manualSecret}
                </span>
                <button type="button" className="btn alt sm" onClick={() => copyText(enrollData.manualSecret, 'Setup key')}>
                  <Copy size={13} /> Copy Key
                </button>
              </div>
              <form onSubmit={confirmMfaEnrollment} style={{ display: 'flex', alignItems: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
                <div className="fld" style={{ marginBottom: 0, width: 210, maxWidth: '100%' }}>
                  <label htmlFor="enrollOtpCode">2. Enter 6-Digit Code</label>
                  <input
                    id="enrollOtpCode"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    placeholder="123456"
                    value={enrollCode}
                    onChange={(e) => setEnrollCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    style={{ fontFamily: 'JetBrains Mono, monospace', letterSpacing: 4, textAlign: 'center', fontSize: 16 }}
                  />
                </div>
                <button type="submit" className="btn ok" disabled={mfaBusy || enrollCode.length !== 6}>
                  Verify &amp; Activate MFA
                </button>
                <button
                  type="button"
                  className="btn alt"
                  disabled={mfaBusy}
                  onClick={() => {
                    setEnrollData(null);
                    setEnrollCode('');
                    setMfaErr('');
                  }}
                >
                  Cancel
                </button>
              </form>
            </div>
          </div>
        )}

        {mfa.enabled && (
          <div>
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', fontSize: 13, color: 'var(--mut)', marginBottom: 14 }}>
              <span>Enrolled: <strong style={{ color: 'var(--tx)' }}>{mfa.enrolledAt ? new Date(mfa.enrolledAt).toLocaleString() : 'Active'}</strong></span>
              <span>Backup codes remaining: <strong className="mono" style={{ color: mfa.backupCodesRemaining <= 2 ? 'var(--warn)' : 'var(--ok)' }}>{mfa.backupCodesRemaining} / 10</strong></span>
            </div>

            {mfaAction === 'NONE' && (
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn alt"
                  onClick={() => {
                    setMfaAction('REGEN');
                    setActionCode('');
                    setMfaErr('');
                  }}
                >
                  <RefreshCw size={14} /> Regenerate Backup Codes
                </button>
                <button
                  type="button"
                  className="btn bad"
                  onClick={() => {
                    setMfaAction('DISABLE');
                    setActionCode('');
                    setMfaErr('');
                  }}
                >
                  <ShieldOff size={14} /> Disable MFA
                </button>
              </div>
            )}

            {mfaAction === 'REGEN' && (
              <form onSubmit={handleRegenerateBackupCodes} style={{ display: 'flex', alignItems: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
                <div className="fld" style={{ marginBottom: 0, width: 240, maxWidth: '100%' }}>
                  <label htmlFor="regenCode">Confirm with 6-Digit Authenticator Code</label>
                  <input
                    id="regenCode"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    autoFocus
                    placeholder="123456"
                    value={actionCode}
                    onChange={(e) => setActionCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    style={{ fontFamily: 'JetBrains Mono, monospace', letterSpacing: 4, textAlign: 'center' }}
                  />
                </div>
                <button type="submit" className="btn warn" disabled={mfaBusy || actionCode.length !== 6}>
                  <KeyRound size={14} /> {mfaBusy ? 'Generating…' : 'Generate 10 New Codes'}
                </button>
                <button type="button" className="btn alt" onClick={() => setMfaAction('NONE')}>
                  Cancel
                </button>
              </form>
            )}

            {mfaAction === 'DISABLE' && (
              <form onSubmit={handleDisableMfa} style={{ display: 'flex', alignItems: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
                <div className="fld" style={{ marginBottom: 0, width: 260, maxWidth: '100%' }}>
                  <label htmlFor="disableCode">Authenticator or Backup Code</label>
                  <input
                    id="disableCode"
                    maxLength={24}
                    required
                    autoFocus
                    placeholder="123456 or XXXX-XXXX"
                    value={actionCode}
                    onChange={(e) => setActionCode(e.target.value)}
                    style={{ fontFamily: 'JetBrains Mono, monospace' }}
                  />
                </div>
                <button type="submit" className="btn bad" disabled={mfaBusy || actionCode.trim().length < 6}>
                  <ShieldOff size={14} /> {mfaBusy ? 'Disabling…' : 'Confirm Disable MFA'}
                </button>
                <button type="button" className="btn alt" onClick={() => setMfaAction('NONE')}>
                  Cancel
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      <form onSubmit={save} style={{ display: 'grid', gap: 18 }}>
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Clock size={19} color="var(--dock)" />
              <h3 style={{ margin: 0 }}>Admin Session Expiry (Idle Auto-Logout)</h3>
            </div>
            <span className="badge ok">
              {idleTimeoutMinutes >= 60 && idleTimeoutMinutes % 60 === 0
                ? `${idleTimeoutMinutes / 60} hr${idleTimeoutMinutes === 60 ? '' : 's'} idle`
                : `${idleTimeoutMinutes} min idle`}
            </span>
          </div>
          <p style={{ color: 'var(--mut)', fontSize: 13.5, marginBottom: 12 }}>
            Automatically signs out inactive admin sessions on both the browser and server after the configured duration (1 to 1440 minutes).
          </p>
          {!idleTimeoutSchemaReady && (
            <div className="alert warn">
              <ShieldAlert size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Run <code className="mono">supabase/migrations/010_admin_session_idle_timeout.sql</code> in your Supabase SQL Editor to persist custom idle timeout values (currently using the 10-minute default).
            </div>
          )}
          <div className="adm-grid-2" style={{ alignItems: 'end' }}>
            <div className="fld" style={{ marginBottom: 0 }}>
              <label htmlFor="adminIdleTimeoutMinutes">Idle Logout Timeout (minutes, 1–1440)</label>
              <input
                id="adminIdleTimeoutMinutes"
                type="number"
                min={1}
                max={1440}
                step={1}
                required
                value={idleTimeoutMinutes}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  setIdleTimeoutMinutes(Number.isNaN(val) ? 10 : Math.min(1440, Math.max(1, val)));
                }}
              />
            </div>
            <div className="fld" style={{ marginBottom: 0 }}>
              <label>Quick Presets</label>
              <div className="adm-preset-row">
                {[
                  { label: '5m', mins: 5 },
                  { label: '10m', mins: 10 },
                  { label: '15m', mins: 15 },
                  { label: '30m', mins: 30 },
                  { label: '60m', mins: 60 },
                  { label: '2h', mins: 120 },
                ].map((preset) => (
                  <button
                    key={preset.mins}
                    type="button"
                    className={`btn alt sm ${idleTimeoutMinutes === preset.mins ? 'on' : ''}`}
                    onClick={() => setIdleTimeoutMinutes(preset.mins)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="card">
          <h3 style={{ marginBottom: 12 }}>Website Configuration</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 12 }}>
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
          <div className="adm-grid-2">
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

        <button type="submit" className="btn ok" style={{ width: 'fit-content' }}>Save All Settings</button>
      </form>

      <div className="card" style={{ marginTop: 20 }}>
        <h3 style={{ marginBottom: 10 }}>Registered Administrators (Backed by Server Allowlist)</h3>
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr><th>Email</th><th>Role</th><th>Status</th><th>MFA</th><th>Last Login</th></tr>
            </thead>
            <tbody>
              {admins.map((a) => (
                <tr key={a.id}>
                  <td className="mono">{a.email}</td>
                  <td><span className="badge">{a.role}</span></td>
                  <td><span className={`badge ${a.is_active ? 'ok' : 'bad'}`}>{a.is_active ? 'Active' : 'Disabled'}</span></td>
                  <td><span className={`badge ${a.mfa_enabled ? 'ok' : ''}`}>{a.mfa_enabled ? 'TOTP' : 'Off'}</span></td>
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

