import { Router } from 'express';
import { z } from 'zod';
import { config, getIntegrationStatus, validateRequiredEnv } from '../config.js';
import { getSupabaseAdmin } from '../supabase.js';
import {
  generateSessionToken,
  getClientMeta,
  hashSecretValue,
  recordSecurityEvent,
  requireAdminAuth,
  safeTimingEqual,
  setCachedAdminIdleTimeoutSeconds,
} from '../security.js';
import { decryptSecret, encryptSecret, getMfaEncryptionMetadata, isMfaEncryptionReady } from '../mfaCrypto.js';
import {
  generateBackupCodes,
  generateQrCodeDataUrl,
  generateTotpSecret,
  normalizeBackupCode,
  verifyTotpToken,
} from '../mfaService.js';

export const adminOpsRouter = Router();
adminOpsRouter.use(requireAdminAuth);

// Authenticated readiness & environment diagnostics (moved off public /api/health)
adminOpsRouter.get('/health', (_req, res) => {
  res.json({
    ok: true,
    integrations: getIntegrationStatus(),
    envValidation: validateRequiredEnv(),
    mfaEncryption: getMfaEncryptionMetadata(),
    timestamp: new Date().toISOString(),
  });
});

// Admin Dashboard Overview
adminOpsRouter.get('/overview', async (_req, res) => {
  const supabase = getSupabaseAdmin();

  const [
    secHighRes,
    projectsRes,
    experiencesRes,
    certsRes,
    recentEventsRes,
  ] = await Promise.all([
    supabase.from('security_events').select('id', { count: 'exact', head: true }).in('severity', ['HIGH', 'CRITICAL']),
    supabase.from('projects').select('id', { count: 'exact', head: true }),
    supabase.from('work_experiences').select('id', { count: 'exact', head: true }),
    supabase.from('certifications').select('id', { count: 'exact', head: true }),
    supabase.from('security_events').select('*').order('created_at', { ascending: false }).limit(8),
  ]);

  res.json({
    metrics: {
      highSecurityAlerts: secHighRes.count || 0,
      totalProjects: projectsRes.count || 0,
      totalExperiences: experiencesRes.count || 0,
      totalCertifications: certsRes.count || 0,
    },
    recentSecurityEvents: recentEventsRes.data || [],
    integrations: getIntegrationStatus(),
  });
});

// Recent Visitor Contact Messages (Read-only)
adminOpsRouter.get('/messages', async (_req, res) => {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('contact_messages')
    .select('id, name, email, message, email_status, is_read, created_at')
    .order('created_at', { ascending: false })
    .limit(10);

  if (error) {
    return res.json({ messages: [], tableReady: false });
  }
  return res.json({ messages: data || [], tableReady: true });
});

// Security Events & Audit Logs
adminOpsRouter.get('/security', async (_req, res) => {
  const supabase = getSupabaseAdmin();
  const [eventsRes, notifRes, sessionsRes] = await Promise.all([
    supabase.from('security_events').select('*').order('created_at', { ascending: false }).limit(150),
    supabase.from('notification_logs').select('*').order('created_at', { ascending: false }).limit(100),
    supabase
      .from('admin_sessions')
      .select('id, email, ip_address, user_agent, expires_at, revoked_at, last_seen_at, created_at')
      .order('created_at', { ascending: false })
      .limit(30),
  ]);

  res.json({
    events: eventsRes.data || [],
    notifications: notifRes.data || [],
    adminSessions: sessionsRes.data || [],
  });
});

adminOpsRouter.post('/security/sessions/:id/revoke', async (req, res) => {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('admin_sessions')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });

  await recordSecurityEvent({
    eventType: 'ADMIN_SESSION_REVOKED',
    severity: 'MEDIUM',
    actorEmail: req.admin!.email,
    path: req.originalUrl,
    details: { revokedSessionId: req.params.id },
  });

  res.json({ ok: true });
});

// Application Settings (Website Config, Resume Config, Admin Config, Admin MFA Status)
adminOpsRouter.get('/settings', async (req, res) => {
  const supabase = getSupabaseAdmin();
  const [siteRes, resumeRes, adminsWithMfaRes] = await Promise.all([
    supabase.from('website_configs').select('*').order('updated_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('resume_configs').select('*').order('updated_at', { ascending: false }).limit(1).maybeSingle(),
    supabase
      .from('admin_configs')
      .select('id, email, display_name, role, is_active, last_login_at, created_at, mfa_enabled, mfa_enrolled_at, mfa_backup_codes_hash'),
  ]);

  let mfaSchemaReady = !adminsWithMfaRes.error;
  let adminRows: Array<{
    id: string;
    email: string;
    display_name: string;
    role: string;
    is_active: boolean;
    last_login_at: string | null;
    created_at: string;
    mfa_enabled?: boolean;
    mfa_enrolled_at?: string | null;
    mfa_backup_codes_hash?: string[];
  }> = adminsWithMfaRes.data || [];

  if (adminsWithMfaRes.error) {
    mfaSchemaReady = false;
    const fallbackRes = await supabase
      .from('admin_configs')
      .select('id, email, display_name, role, is_active, last_login_at, created_at');
    adminRows = fallbackRes.data || [];
  }

  const currentAdmin = adminRows.find((a) => a.id === req.admin?.adminId || a.email === req.admin?.email);
  const safeAdmins = adminRows.map((a) => ({
    id: a.id,
    email: a.email,
    display_name: a.display_name,
    role: a.role,
    is_active: a.is_active,
    last_login_at: a.last_login_at,
    created_at: a.created_at,
    mfa_enabled: Boolean(a.mfa_enabled),
  }));

  const defaultIdleMins = Math.max(1, Math.round(config.adminSessionIdleTimeoutSeconds / 60));
  const rawIdleMins = siteRes.data && 'admin_idle_timeout_minutes' in siteRes.data
    ? Number((siteRes.data as { admin_idle_timeout_minutes?: unknown }).admin_idle_timeout_minutes)
    : NaN;
  const idleTimeoutSchemaReady = Boolean(!siteRes.data || 'admin_idle_timeout_minutes' in siteRes.data);
  const adminIdleTimeoutMinutes =
    Number.isFinite(rawIdleMins) && rawIdleMins >= 1 && rawIdleMins <= 1440
      ? Math.round(rawIdleMins)
      : defaultIdleMins;

  res.json({
    websiteConfig: siteRes.data || null,
    resumeConfig: resumeRes.data || null,
    adminIdleTimeoutMinutes,
    idleTimeoutSchemaReady,
    admins: safeAdmins,
    integrations: getIntegrationStatus(),
    envAllowlistCount: config.adminEmail ? 1 : 0,
    mfa: {
      enabled: Boolean(currentAdmin?.mfa_enabled),
      enrolledAt: currentAdmin?.mfa_enrolled_at || null,
      backupCodesRemaining: Array.isArray(currentAdmin?.mfa_backup_codes_hash)
        ? currentAdmin.mfa_backup_codes_hash.length
        : 0,
      issuer: siteRes.data?.site_title || 'Portfolio Control Plane',
      schemaReady: mfaSchemaReady,
      encryptionReady: isMfaEncryptionReady(),
      encryptionMode: getMfaEncryptionMetadata().mode,
    },
  });
});

const settingsSchema = z.object({
  websiteConfig: z.object({
    site_title: z.string().trim().min(1).max(160),
    site_description: z.string().trim().max(400),
    brand_prompt_text: z.string().trim().min(1).max(40),
    hero_status_label: z.string().trim().min(1).max(120),
    contact_subtitle: z.string().trim().max(240),
    footer_text: z.string().trim().max(240),
    default_theme: z.enum(['dark', 'light']),
  }),
  resumeConfig: z.object({
    filename_prefix: z.string().trim().min(1).max(100),
    header_note: z.string().trim().max(200).optional().default(''),
    ats_footer: z.string().trim().max(200).optional().default(''),
    include_sections: z.object({
      summary: z.boolean(),
      skills: z.boolean(),
      experience: z.boolean(),
      projects: z.boolean(),
      education: z.boolean(),
      certifications: z.boolean(),
      achievements: z.boolean(),
    }),
  }),
  adminIdleTimeoutMinutes: z.coerce
    .number()
    .int('Session expiry must be a whole number of minutes.')
    .min(1, 'Session expiry must be at least 1 minute.')
    .max(1440, 'Session expiry cannot exceed 1440 minutes (24 hours).')
    .optional(),
});

adminOpsRouter.post('/settings', async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const supabase = getSupabaseAdmin();

  let siteRowId = '';
  const { data: existingSite } = await supabase.from('website_configs').select('id').limit(1).maybeSingle();
  if (existingSite) {
    siteRowId = existingSite.id;
    const { error: updErr } = await supabase
      .from('website_configs')
      .update(parsed.data.websiteConfig)
      .eq('id', existingSite.id);
    if (updErr) return res.status(500).json({ error: updErr.message });
  } else {
    const { data: inserted, error: insErr } = await supabase
      .from('website_configs')
      .insert(parsed.data.websiteConfig)
      .select('id')
      .single();
    if (insErr) return res.status(500).json({ error: insErr.message });
    siteRowId = inserted?.id || '';
  }

  let idleTimeoutSaved = false;
  let idleTimeoutSchemaReady = true;
  if (typeof parsed.data.adminIdleTimeoutMinutes === 'number' && siteRowId) {
    const { error: idleErr } = await supabase
      .from('website_configs')
      .update({ admin_idle_timeout_minutes: parsed.data.adminIdleTimeoutMinutes })
      .eq('id', siteRowId);

    if (idleErr) {
      if (/admin_idle_timeout_minutes/i.test(idleErr.message) && /does not exist|schema cache/i.test(idleErr.message)) {
        idleTimeoutSchemaReady = false;
      } else {
        return res.status(500).json({ error: idleErr.message });
      }
    } else {
      idleTimeoutSaved = true;
      setCachedAdminIdleTimeoutSeconds(parsed.data.adminIdleTimeoutMinutes * 60);
      const meta = getClientMeta(req);
      await recordSecurityEvent({
        eventType: 'ADMIN_IDLE_TIMEOUT_UPDATED',
        severity: 'MEDIUM',
        actorEmail: req.admin!.email,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        path: req.originalUrl,
        details: { adminIdleTimeoutMinutes: parsed.data.adminIdleTimeoutMinutes },
      });
    }
  }

  const { data: existingResume } = await supabase.from('resume_configs').select('id').limit(1).maybeSingle();
  if (existingResume) {
    await supabase
      .from('resume_configs')
      .update({ ...parsed.data.resumeConfig, is_active: true })
      .eq('id', existingResume.id);
  } else {
    await supabase.from('resume_configs').insert({ ...parsed.data.resumeConfig, is_active: true });
  }

  res.json({
    ok: true,
    idleTimeoutSaved,
    idleTimeoutSchemaReady,
    adminIdleTimeoutMinutes: idleTimeoutSaved ? parsed.data.adminIdleTimeoutMinutes : undefined,
  });
});

// Admin MFA Enrollment & Management (Inside Admin Settings)
const mfaEnrollStartSchema = z.object({
  issuer: z.string().trim().max(80).optional().default(''),
});

const mfaEnrollConfirmSchema = z.object({
  enrollToken: z.string().trim().min(20).max(200),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app.'),
});

const mfaTotpCodeSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app.'),
});

const mfaDisableSchema = z.object({
  code: z.string().trim().min(6).max(32),
});

adminOpsRouter.post('/settings/mfa/enroll/start', async (req, res) => {
  if (!isMfaEncryptionReady()) {
    return res.status(503).json({ error: 'Server MFA encryption key is currently unavailable.' });
  }

  const parsed = mfaEnrollStartSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid MFA enrollment request.' });
  }

  const supabase = getSupabaseAdmin();
  const { data: adminRecord, error: adminErr } = await supabase
    .from('admin_configs')
    .select('id, email, mfa_enabled')
    .eq('id', req.admin!.adminId)
    .maybeSingle();

  if (adminErr) {
    return res.status(503).json({
      error: 'Database MFA columns are missing. Run supabase/migrations/005_admin_mfa.sql in Supabase SQL Editor first.',
    });
  }

  if (!adminRecord) {
    return res.status(404).json({ error: 'Administrator record not found.' });
  }

  if (adminRecord.mfa_enabled) {
    return res.status(400).json({ error: 'MFA is already enabled. Disable it first to re-enroll.' });
  }

  const { data: siteCfg } = await supabase
    .from('website_configs')
    .select('site_title')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const issuer = parsed.data.issuer || siteCfg?.site_title || 'Portfolio Control Plane';
  const secret = generateTotpSecret();
  const secretEnc = encryptSecret(secret);
  const enrollToken = generateSessionToken();
  const meta = getClientMeta(req);

  const { error: insertErr } = await supabase.from('otp_verifications').insert({
    purpose: 'ADMIN_MFA_ENROLL',
    email: adminRecord.email,
    otp_hash: hashSecretValue(`MFA_ENROLL:${adminRecord.email}:${enrollToken}`),
    max_attempts: config.otpMaxAttempts,
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    resend_available_at: new Date().toISOString(),
    ip_address: meta.ipAddress,
    user_agent: meta.userAgent,
    metadata: { adminId: adminRecord.id, secretEnc, issuer },
  });

  if (insertErr) {
    return res.status(503).json({
      error: 'Unable to start MFA enrollment. Ensure supabase/migrations/005_admin_mfa.sql has been executed in Supabase.',
    });
  }

  const qr = await generateQrCodeDataUrl(adminRecord.email, secret, issuer);

  return res.json({
    ok: true,
    enrollToken,
    qrCodeUrl: qr.qrCodeUrl,
    manualSecret: secret,
    issuer: qr.issuer,
  });
});

adminOpsRouter.post('/settings/mfa/enroll/confirm', async (req, res) => {
  const parsed = mfaEnrollConfirmSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid verification code.' });
  }

  const supabase = getSupabaseAdmin();
  const enrollHash = hashSecretValue(`MFA_ENROLL:${req.admin!.email}:${parsed.data.enrollToken}`);
  const { data: pending } = await supabase
    .from('otp_verifications')
    .select('*')
    .eq('purpose', 'ADMIN_MFA_ENROLL')
    .eq('email', req.admin!.email)
    .eq('otp_hash', enrollHash)
    .is('verified_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!pending) {
    return res.status(400).json({ error: 'MFA setup session not found. Click Enable Authenticator MFA to start again.' });
  }
  if (new Date(pending.expires_at).getTime() <= Date.now()) {
    return res.status(400).json({ error: 'MFA setup session expired. Please start setup again.' });
  }
  if (pending.attempts >= pending.max_attempts) {
    return res.status(429).json({ error: 'Too many invalid codes. Please restart MFA setup.' });
  }

  const secretEnc = String((pending.metadata as Record<string, unknown> | null)?.secretEnc || '');
  if (!secretEnc) {
    return res.status(400).json({ error: 'Invalid MFA enrollment state.' });
  }

  let secret = '';
  try {
    secret = decryptSecret(secretEnc);
  } catch {
    return res.status(500).json({ error: 'Unable to decrypt pending MFA secret.' });
  }

  const check = verifyTotpToken(secret, parsed.data.code, null);
  if (!check.valid) {
    await supabase
      .from('otp_verifications')
      .update({ attempts: pending.attempts + 1 })
      .eq('id', pending.id);
    return res.status(400).json({ error: 'Invalid 6-digit authenticator code. Check your device clock and try again.' });
  }

  const { backupCodes, backupHashes } = generateBackupCodes(10);
  const nowIso = new Date().toISOString();

  const [{ error: updAdminErr }, { error: updPendingErr }] = await Promise.all([
    supabase
      .from('admin_configs')
      .update({
        mfa_enabled: true,
        mfa_secret_enc: secretEnc,
        mfa_backup_codes_hash: backupHashes,
        mfa_last_used_step: check.step ?? null,
        mfa_enrolled_at: nowIso,
      })
      .eq('id', req.admin!.adminId),
    supabase
      .from('otp_verifications')
      .update({ verified_at: nowIso })
      .eq('id', pending.id),
  ]);

  if (updAdminErr || updPendingErr) {
    return res.status(500).json({ error: updAdminErr?.message || 'Failed to save MFA configuration.' });
  }

  const meta = getClientMeta(req);
  await recordSecurityEvent({
    eventType: 'ADMIN_MFA_ENABLED',
    severity: 'MEDIUM',
    actorEmail: req.admin!.email,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    path: req.originalUrl,
    details: { backupCodesCount: backupCodes.length },
  });

  return res.json({
    ok: true,
    backupCodes,
    mfa: {
      enabled: true,
      enrolledAt: nowIso,
      backupCodesRemaining: backupCodes.length,
    },
  });
});

adminOpsRouter.post('/settings/mfa/regenerate-backup-codes', async (req, res) => {
  const parsed = mfaTotpCodeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter your 6-digit authenticator code.' });
  }

  const supabase = getSupabaseAdmin();
  const { data: adminRecord } = await supabase
    .from('admin_configs')
    .select('id, email, mfa_enabled, mfa_secret_enc, mfa_last_used_step')
    .eq('id', req.admin!.adminId)
    .maybeSingle();

  if (!adminRecord || !adminRecord.mfa_enabled || !adminRecord.mfa_secret_enc) {
    return res.status(400).json({ error: 'MFA is not currently enabled.' });
  }

  let secret = '';
  try {
    secret = decryptSecret(adminRecord.mfa_secret_enc);
  } catch {
    return res.status(500).json({ error: 'Unable to verify existing MFA configuration.' });
  }

  const check = verifyTotpToken(secret, parsed.data.code, adminRecord.mfa_last_used_step);
  if (!check.valid) {
    return res.status(401).json({ error: 'Invalid or already-used 6-digit authenticator code.' });
  }

  const { backupCodes, backupHashes } = generateBackupCodes(10);
  const { error } = await supabase
    .from('admin_configs')
    .update({
      mfa_backup_codes_hash: backupHashes,
      mfa_last_used_step: check.step ?? null,
    })
    .eq('id', adminRecord.id);

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  const meta = getClientMeta(req);
  await recordSecurityEvent({
    eventType: 'ADMIN_MFA_BACKUP_CODES_REGENERATED',
    severity: 'MEDIUM',
    actorEmail: req.admin!.email,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    path: req.originalUrl,
  });

  return res.json({
    ok: true,
    backupCodes,
    backupCodesRemaining: backupCodes.length,
  });
});

adminOpsRouter.post('/settings/mfa/disable', async (req, res) => {
  const parsed = mfaDisableSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Enter your 6-digit authenticator code or a backup recovery code.' });
  }

  const supabase = getSupabaseAdmin();
  const { data: adminRecord } = await supabase
    .from('admin_configs')
    .select('id, email, mfa_enabled, mfa_secret_enc, mfa_backup_codes_hash, mfa_last_used_step')
    .eq('id', req.admin!.adminId)
    .maybeSingle();

  if (!adminRecord || !adminRecord.mfa_enabled || !adminRecord.mfa_secret_enc) {
    return res.status(400).json({ error: 'MFA is not currently enabled.' });
  }

  const rawCode = parsed.data.code.trim();
  let verified = false;

  if (/^\d{6}$/.test(rawCode)) {
    try {
      const secret = decryptSecret(adminRecord.mfa_secret_enc);
      verified = verifyTotpToken(secret, rawCode, adminRecord.mfa_last_used_step).valid;
    } catch {
      verified = false;
    }
  } else {
    const candidateHash = hashSecretValue(normalizeBackupCode(rawCode));
    const existingHashes: string[] = Array.isArray(adminRecord.mfa_backup_codes_hash)
      ? adminRecord.mfa_backup_codes_hash
      : [];
    verified = existingHashes.some((h) => typeof h === 'string' && safeTimingEqual(h, candidateHash));
  }

  if (!verified) {
    return res.status(401).json({ error: 'Invalid authenticator or backup recovery code.' });
  }

  const { error } = await supabase
    .from('admin_configs')
    .update({
      mfa_enabled: false,
      mfa_secret_enc: '',
      mfa_backup_codes_hash: [],
      mfa_last_used_step: null,
      mfa_enrolled_at: null,
    })
    .eq('id', adminRecord.id);

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  const meta = getClientMeta(req);
  await recordSecurityEvent({
    eventType: 'ADMIN_MFA_DISABLED',
    severity: 'MEDIUM',
    actorEmail: req.admin!.email,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    path: req.originalUrl,
  });

  return res.json({ ok: true });
});
