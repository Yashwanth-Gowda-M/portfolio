import React, { useEffect, useState } from 'react';
import { Lock, Mail, ShieldAlert, ShieldCheck, Terminal, ArrowLeft, KeyRound } from 'lucide-react';
import { apiFetch, ApiError } from '../api';

interface AdminLoginProps {
  onSuccess: (admin: { email: string; displayName: string; role: string }) => void;
  notice?: string;
}

export function AdminLogin({ onSuccess, notice }: AdminLoginProps) {
  const [step, setStep] = useState<'EMAIL' | 'OTP' | 'MFA'>('EMAIL');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [challengeToken, setChallengeToken] = useState('');
  const [mfaMode, setMfaMode] = useState<'TOTP' | 'BACKUP'>('TOTP');
  const [mfaCode, setMfaCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(notice || '');
  const [info, setInfo] = useState('');
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (notice) {
      setError(notice);
    }
  }, [notice]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string; resendCooldownSeconds: number }>('/api/admin/auth/request-otp', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      });
      setCooldown(res.resendCooldownSeconds || 60);
      setInfo(res.message);
      setStep('OTP');
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (typeof err.data.retryAfterSeconds === 'number') {
          setCooldown(err.data.retryAfterSeconds);
        }
      } else {
        setError('Unable to reach authentication server.');
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{
        admin?: { email: string; displayName: string; role: string };
        mfaRequired?: boolean;
        challengeToken?: string;
        message?: string;
      }>('/api/admin/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), otp: otp.trim() }),
      });
      if (res.mfaRequired && res.challengeToken) {
        setChallengeToken(res.challengeToken);
        setMfaMode('TOTP');
        setMfaCode('');
        setInfo(res.message || 'Enter the 6-digit code from your authenticator app.');
        setStep('MFA');
        return;
      }
      if (res.admin) {
        onSuccess(res.admin);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyMfa(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const endpoint = mfaMode === 'TOTP' ? '/api/admin/auth/mfa/verify' : '/api/admin/auth/mfa/backup-verify';
      const body =
        mfaMode === 'TOTP'
          ? { challengeToken, code: mfaCode.trim() }
          : { challengeToken, backupCode: mfaCode.trim() };
      const res = await apiFetch<{ admin: { email: string; displayName: string; role: string } }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      onSuccess(res.admin);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'MFA verification failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    if (cooldown > 0) return;
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string; resendCooldownSeconds: number }>('/api/admin/auth/request-otp', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      });
      setCooldown(res.resendCooldownSeconds || 60);
      setInfo('A new OTP has been dispatched.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resend OTP.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="card login-card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <span className="badge ok mono">
            <Lock size={12} style={{ marginRight: 5 }} /> ADMIN CONTROL PLANE
          </span>
          <a href="/" className="mono" style={{ fontSize: 12 }}>
            <ArrowLeft size={12} style={{ verticalAlign: 'middle' }} /> Portfolio
          </a>
        </div>

        <h1 style={{ fontSize: 24, marginBottom: 6 }}>Administrator Sign-In</h1>
        <p style={{ color: 'var(--mut)', fontSize: 13.5, marginBottom: 18 }}>
          Authorized administrator access only. Unauthorized login attempts are logged and trigger immediate security alerts.
        </p>

        {error && (
          <div className="alert bad">
            <ShieldAlert size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            {error}
          </div>
        )}
        {info && <div className="alert ok">{info}</div>}

        {step === 'EMAIL' && (
          <form onSubmit={handleRequestOtp}>
            <div className="fld">
              <label htmlFor="adminEmail">REGISTERED ADMINISTRATOR EMAIL</label>
              <input
                id="adminEmail"
                type="email"
                required
                autoFocus
                placeholder="admin@gmail.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <button type="submit" className="btn" style={{ width: '100%' }} disabled={loading}>
              <Mail size={15} /> {loading ? 'Validating Allowlist…' : 'Send One-Time Passcode'}
            </button>
          </form>
        )}

        {step === 'OTP' && (
          <form onSubmit={handleVerifyOtp}>
            <div className="fld">
              <label htmlFor="adminOtp">6-DIGIT OTP SENT TO {email.toUpperCase()}</label>
              <input
                id="adminOtp"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                autoFocus
                placeholder="123456"
                style={{ letterSpacing: 6, textAlign: 'center', fontFamily: 'JetBrains Mono, monospace', fontSize: 20 }}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            </div>
            <button type="submit" className="btn ok" style={{ width: '100%', marginBottom: 10 }} disabled={loading}>
              <Terminal size={15} /> {loading ? 'Verifying Session…' : 'Verify & Continue'}
            </button>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
              <button type="button" className="btn alt sm" disabled={cooldown > 0 || loading} onClick={handleResend}>
                {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend OTP'}
              </button>
              <button
                type="button"
                className="btn alt sm"
                onClick={() => {
                  setStep('EMAIL');
                  setOtp('');
                  setError('');
                }}
              >
                Change Email
              </button>
            </div>
          </form>
        )}

        {step === 'MFA' && (
          <form onSubmit={handleVerifyMfa}>
            <div className="fld">
              <label htmlFor="adminMfaCode">
                {mfaMode === 'TOTP' ? '6-DIGIT AUTHENTICATOR CODE' : 'ONE-TIME BACKUP RECOVERY CODE'}
              </label>
              <input
                id="adminMfaCode"
                inputMode={mfaMode === 'TOTP' ? 'numeric' : 'text'}
                maxLength={mfaMode === 'TOTP' ? 6 : 24}
                required
                autoFocus
                placeholder={mfaMode === 'TOTP' ? '123456' : 'XXXX-XXXX'}
                style={{ letterSpacing: mfaMode === 'TOTP' ? 6 : 3, textAlign: 'center', fontFamily: 'JetBrains Mono, monospace', fontSize: 20 }}
                value={mfaCode}
                onChange={(e) =>
                  setMfaCode(mfaMode === 'TOTP' ? e.target.value.replace(/\D/g, '').slice(0, 6) : e.target.value)
                }
              />
            </div>
            <button type="submit" className="btn ok" style={{ width: '100%', marginBottom: 10 }} disabled={loading}>
              <ShieldCheck size={15} /> {loading ? 'Verifying MFA…' : 'Complete MFA Sign-In'}
            </button>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn alt sm"
                onClick={() => {
                  setMfaMode((m) => (m === 'TOTP' ? 'BACKUP' : 'TOTP'));
                  setMfaCode('');
                  setError('');
                }}
              >
                <KeyRound size={13} /> {mfaMode === 'TOTP' ? 'Use Backup Code' : 'Use Authenticator Code'}
              </button>
              <button
                type="button"
                className="btn alt sm"
                onClick={() => {
                  setStep('EMAIL');
                  setOtp('');
                  setChallengeToken('');
                  setMfaCode('');
                  setError('');
                  setInfo('');
                }}
              >
                Start Over
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
