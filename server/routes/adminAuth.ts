import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { getSupabaseAdmin, isSupabaseConfigured } from '../supabase.js';
import {
  ADMIN_COOKIE_NAME,
  checkDistributedRateLimit,
  clearAuthCookie,
  extractAdminToken,
  generateOtpCode,
  generateSessionToken,
  getClientMeta,
  getEffectiveAdminIdleTimeoutSeconds,
  hashSecretValue,
  recordSecurityEvent,
  requireAdminAuth,
  safeTimingEqual,
  setAuthCookie,
} from '../security.js';
import { EmailTemplates, sendResendEmail, sendSecurityAlertEmail } from '../email.js';
import { decryptSecret } from '../mfaCrypto.js';
import { normalizeBackupCode, verifyTotpToken } from '../mfaService.js';

export const adminAuthRouter = Router();

const requestOtpSchema = z.object({
  email: z.string().trim().email().max(254),
});

const verifyOtpSchema = z.object({
  email: z.string().trim().email().max(254),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
});

const verifyMfaTotpSchema = z.object({
  challengeToken: z.string().trim().min(20).max(200),
  code: z.string().trim().regex(/^\d{6}$/, 'Authenticator code must be 6 digits'),
});

const verifyMfaBackupSchema = z.object({
  challengeToken: z.string().trim().min(20).max(200),
  backupCode: z.string().trim().min(6).max(32),
});

function isAuthorizedAdminEmail(email: string): boolean {
  if (!config.adminEmail) return false;
  return email.trim().toLowerCase() === config.adminEmail;
}

async function ensureAuthorizedAdminRecords(email: string) {
  const supabase = getSupabaseAdmin();
  const { data: existingAdmin } = await supabase
    .from('admin_configs')
    .select('*')
    .eq('email', email)
    .maybeSingle();

  if (existingAdmin) {
    return existingAdmin;
  }

  const { data: created, error } = await supabase
    .from('admin_configs')
    .insert({
      email,
      display_name: 'Yashwanth Gowda M',
      role: 'SUPER_ADMIN',
      is_active: true,
    })
    .select()
    .single();

  if (error || !created) return null;
  return created;
}

async function handleUnauthorizedAttempt(params: {
  attemptedEmail: string;
  ipAddress: string;
  userAgent: string;
  path: string;
  eventType?: string;
}) {
  const timestamp = new Date().toISOString();

  // Notification abuse protection: cap alert emails per IP / pair while NEVER dropping security_events
  const ipAlertLimit = await checkDistributedRateLimit(`sec-alert-ip:${params.ipAddress}`, 8, 15 * 60 * 1000);
  const pairAlertLimit = await checkDistributedRateLimit(
    `sec-alert-pair:${params.ipAddress}:${params.attemptedEmail}`,
    3,
    10 * 60 * 1000
  );
  const emailAllowed = ipAlertLimit.allowed && pairAlertLimit.allowed;

  let alertSent = false;
  let alertError = '';

  if (emailAllowed) {
    const mailRes = await sendSecurityAlertEmail({
      attemptedEmail: params.attemptedEmail,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      timestamp,
      metadata: {
        eventType: 'Unauthorized Admin Portal Access Attempt',
        attemptedEmail: params.attemptedEmail,
        ipAddress: params.ipAddress,
      },
    });
    alertSent = mailRes.ok;
    alertError = mailRes.error || '';
  } else {
    alertError = 'Security email notification throttled for abuse protection; audit event preserved.';
  }

  await recordSecurityEvent({
    eventType: params.eventType || 'UNAUTHORIZED_ADMIN_LOGIN',
    severity: 'HIGH',
    attemptedEmail: params.attemptedEmail,
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    path: params.path,
    details: {
      eventLabel: 'Unauthorized Admin Portal Access Attempt',
      emailThrottled: !emailAllowed,
      emailError: alertError || undefined,
    },
    notificationSent: alertSent,
  });
}

async function issueAdminSession(params: {
  req: Parameters<typeof setAuthCookie>[0];
  res: Parameters<typeof setAuthCookie>[1];
  adminRecord: { id: string; email: string; display_name: string; role: string };
  meta: { ipAddress: string; userAgent: string };
  challengeId: string;
  mfaMethod: 'none' | 'totp' | 'backup_code';
}) {
  const supabase = getSupabaseAdmin();
  const rawToken = generateSessionToken();
  const tokenHash = hashSecretValue(rawToken);
  const expiresAt = new Date(Date.now() + config.adminSessionMaxAgeSeconds * 1000).toISOString();

  const nowIso = new Date().toISOString();
  const { error: sessErr } = await supabase.from('admin_sessions').insert({
    admin_id: params.adminRecord.id,
    email: params.adminRecord.email,
    token_hash: tokenHash,
    ip_address: params.meta.ipAddress,
    user_agent: params.meta.userAgent,
    last_seen_at: nowIso,
    expires_at: expiresAt,
  });

  if (sessErr) {
    return params.res.status(500).json({ error: 'Failed to create administrator session.' });
  }

  await supabase
    .from('admin_configs')
    .update({ last_login_at: new Date().toISOString() })
    .eq('id', params.adminRecord.id);

  await recordSecurityEvent({
    eventType: 'ADMIN_LOGIN_SUCCESS',
    severity: 'INFO',
    actorEmail: params.adminRecord.email,
    ipAddress: params.meta.ipAddress,
    userAgent: params.meta.userAgent,
    path: params.req.originalUrl,
    details: {
      challengeId: params.challengeId,
      provider: 'resend',
      mfa: params.mfaMethod,
    },
  });

  setAuthCookie(params.req, params.res, ADMIN_COOKIE_NAME, rawToken, config.adminSessionMaxAgeSeconds);
  const idleTimeoutSeconds = await getEffectiveAdminIdleTimeoutSeconds();

  return params.res.json({
    ok: true,
    idleTimeoutSeconds,
    admin: {
      email: params.adminRecord.email,
      displayName: params.adminRecord.display_name,
      role: params.adminRecord.role,
    },
  });
}

async function loadPendingMfaChallenge(challengeToken: string, ipAddress: string) {
  const ipRate = await checkDistributedRateLimit(`admin-mfa-ip:${ipAddress}`, 15, 15 * 60 * 1000);
  if (!ipRate.allowed) {
    return {
      ok: false as const,
      errorStatus: 429 as const,
      retryAfterSec: ipRate.retryAfterSec,
      error: 'Too many MFA verification attempts. Try again later.',
    };
  }

  const supabase = getSupabaseAdmin();
  const challengeHash = hashSecretValue(`MFA_CHALLENGE:${challengeToken}`);
  const { data: challenge } = await supabase
    .from('otp_verifications')
    .select('*')
    .eq('purpose', 'ADMIN_MFA_CHALLENGE')
    .eq('otp_hash', challengeHash)
    .is('verified_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!challenge) {
    return { ok: false as const, errorStatus: 400 as const, error: 'MFA session challenge not found. Please sign in again.' };
  }

  if (new Date(challenge.expires_at).getTime() <= Date.now()) {
    return { ok: false as const, errorStatus: 400 as const, error: 'MFA challenge expired. Please request a new OTP.' };
  }

  if (challenge.attempts >= challenge.max_attempts) {
    return { ok: false as const, errorStatus: 429 as const, error: 'Maximum MFA attempts exceeded. Please sign in again.' };
  }

  if (!isAuthorizedAdminEmail(challenge.email)) {
    return { ok: false as const, errorStatus: 403 as const, error: 'You are not allowed to access the administrator portal.' };
  }

  const adminRecord = await ensureAuthorizedAdminRecords(challenge.email);
  if (!adminRecord || !adminRecord.is_active) {
    return { ok: false as const, errorStatus: 403 as const, error: 'You are not allowed to access the administrator portal.' };
  }

  if (!adminRecord.mfa_enabled || !adminRecord.mfa_secret_enc) {
    return { ok: false as const, errorStatus: 400 as const, error: 'MFA is not enabled for this administrator account.' };
  }

  return { ok: true as const, challenge, adminRecord };
}

adminAuthRouter.post('/request-otp', async (req, res) => {
  if (!isSupabaseConfigured() || !config.adminEmail) {
    return res.status(503).json({
      error: 'Administrator authentication service is temporarily unavailable.',
    });
  }

  if (!config.resendApiKey || !config.otpFromEmail) {
    return res.status(503).json({
      error: 'Verification email delivery is temporarily unavailable.',
    });
  }

  const parsed = requestOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }

  const email = parsed.data.email.toLowerCase();
  const meta = getClientMeta(req);

  // Check authorization FIRST so every unauthorized attempt is always audited
  if (!isAuthorizedAdminEmail(email)) {
    await handleUnauthorizedAttempt({
      attemptedEmail: email,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      path: req.originalUrl,
    });

    const ipRate = await checkDistributedRateLimit(`admin-unauth-ip:${meta.ipAddress}`, 20, 15 * 60 * 1000);
    if (!ipRate.allowed) {
      res.setHeader('Retry-After', String(ipRate.retryAfterSec));
      return res.status(429).json({
        error: `Too many failed attempts from this IP. Retry in ${ipRate.retryAfterSec}s.`,
      });
    }

    return res.status(403).json({
      error: 'You are not allowed to access the administrator portal.',
    });
  }

  // Authorized admin email rate-limiting & DB-backed resend cooldown
  const ipRate = await checkDistributedRateLimit(`admin-otp-ip:${meta.ipAddress}`, 10, 15 * 60 * 1000);
  if (!ipRate.allowed) {
    res.setHeader('Retry-After', String(ipRate.retryAfterSec));
    return res.status(429).json({
      error: `Too many requests from this IP. Retry in ${ipRate.retryAfterSec}s.`,
    });
  }

  const emailRate = await checkDistributedRateLimit(`admin-otp-email:${email}`, 5, 15 * 60 * 1000);
  if (!emailRate.allowed) {
    res.setHeader('Retry-After', String(emailRate.retryAfterSec));
    return res.status(429).json({
      error: `Too many OTP requests for this email. Retry in ${emailRate.retryAfterSec}s.`,
    });
  }

  const adminRecord = await ensureAuthorizedAdminRecords(email);
  if (!adminRecord || !adminRecord.is_active) {
    return res.status(403).json({
      error: 'You are not allowed to access the administrator portal.',
    });
  }

  const supabase = getSupabaseAdmin();

  const { data: latestOtp } = await supabase
    .from('otp_verifications')
    .select('resend_available_at')
    .eq('purpose', 'ADMIN_LOGIN')
    .eq('email', email)
    .is('verified_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latestOtp && new Date(latestOtp.resend_available_at).getTime() > Date.now()) {
    const waitSec = Math.ceil((new Date(latestOtp.resend_available_at).getTime() - Date.now()) / 1000);
    res.setHeader('Retry-After', String(waitSec));
    return res.status(429).json({
      error: `Please wait ${waitSec}s before requesting another OTP.`,
      retryAfterSeconds: waitSec,
    });
  }

  // Generate 6-digit OTP, store salted HMAC hash in otp_verifications, and deliver directly via Resend (OTP_FROM_EMAIL)
  const otp = generateOtpCode();
  const now = Date.now();
  const expiresAt = new Date(now + config.otpExpirySeconds * 1000).toISOString();
  const resendAvailableAt = new Date(now + config.otpResendCooldownSeconds * 1000).toISOString();

  const { data: challengeRow, error: insertErr } = await supabase
    .from('otp_verifications')
    .insert({
      purpose: 'ADMIN_LOGIN',
      email,
      otp_hash: hashSecretValue(`ADMIN:${email}:${otp}`),
      max_attempts: config.otpMaxAttempts,
      expires_at: expiresAt,
      resend_available_at: resendAvailableAt,
      ip_address: meta.ipAddress,
      user_agent: meta.userAgent,
      metadata: { provider: 'resend' },
    })
    .select('id')
    .single();

  if (insertErr || !challengeRow) {
    return res.status(500).json({ error: 'Unable to initiate administrator OTP verification.' });
  }

  const tpl = EmailTemplates.adminLoginOtp({
    otp,
    expiryMinutes: Math.max(1, Math.round(config.otpExpirySeconds / 60)),
  });

  const mailRes = await sendResendEmail({
    to: email,
    subject: tpl.subject,
    html: tpl.html,
    templateName: 'admin_login_otp',
    metadata: { email, challengeId: challengeRow.id },
  });

  if (!mailRes.ok) {
    // Expire failed challenge immediately so user can retry cleanly once Resend config is fixed
    await supabase
      .from('otp_verifications')
      .update({ expires_at: new Date().toISOString() })
      .eq('id', challengeRow.id);

    await recordSecurityEvent({
      eventType: 'ADMIN_OTP_DELIVERY_FAILED',
      severity: 'MEDIUM',
      actorEmail: email,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      path: req.originalUrl,
      details: { message: mailRes.error || 'Resend delivery failed', from: config.otpFromEmail },
    });

    console.error(`[${String(res.locals.requestId || 'unknown')}] Admin OTP delivery failed:`, mailRes.error || 'Delivery failed');
    return res.status(503).json({
      error: 'Unable to send verification code right now. Please try again shortly.',
    });
  }

  await recordSecurityEvent({
    eventType: 'ADMIN_OTP_SENT',
    severity: 'INFO',
    actorEmail: email,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    path: req.originalUrl,
    details: { provider: 'resend', from: config.otpFromEmail, providerId: mailRes.id || '' },
  });

  return res.json({
    ok: true,
    expiresInSeconds: config.otpExpirySeconds,
    resendCooldownSeconds: config.otpResendCooldownSeconds,
    message: `6-digit verification OTP sent to ${email} via Resend.`,
  });
});

adminAuthRouter.post('/verify-otp', async (req, res) => {
  if (!isSupabaseConfigured() || !config.adminEmail) {
    return res.status(503).json({ error: 'Database service is not configured.' });
  }

  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid email or 6-digit OTP format.' });
  }

  const email = parsed.data.email.toLowerCase();
  const otp = parsed.data.otp;
  const meta = getClientMeta(req);

  if (!isAuthorizedAdminEmail(email)) {
    await handleUnauthorizedAttempt({
      attemptedEmail: email,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      path: req.originalUrl,
      eventType: 'UNAUTHORIZED_ADMIN_OTP_VERIFY',
    });
    return res.status(403).json({ error: 'You are not allowed to access the administrator portal.' });
  }

  const ipRate = await checkDistributedRateLimit(`admin-verify-ip:${meta.ipAddress}`, 15, 15 * 60 * 1000);
  const emailVerifyRate = await checkDistributedRateLimit(`admin-verify-email:${email}`, 15, 15 * 60 * 1000);
  if (!ipRate.allowed || !emailVerifyRate.allowed) {
    const retrySec = Math.max(ipRate.retryAfterSec, emailVerifyRate.retryAfterSec, 1);
    res.setHeader('Retry-After', String(retrySec));
    await recordSecurityEvent({
      eventType: 'ADMIN_OTP_RATE_LIMITED',
      severity: 'HIGH',
      attemptedEmail: email,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      path: req.originalUrl,
    });
    return res.status(429).json({ error: 'Too many verification attempts. Try again later.' });
  }

  const adminRecord = await ensureAuthorizedAdminRecords(email);
  if (!adminRecord || !adminRecord.is_active) {
    return res.status(403).json({ error: 'You are not allowed to access the administrator portal.' });
  }

  const supabase = getSupabaseAdmin();
  const { data: challenge } = await supabase
    .from('otp_verifications')
    .select('*')
    .eq('purpose', 'ADMIN_LOGIN')
    .eq('email', email)
    .is('verified_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!challenge) {
    return res.status(400).json({ error: 'No pending OTP found. Please request a new 6-digit code.' });
  }

  if (new Date(challenge.expires_at).getTime() <= Date.now()) {
    return res.status(400).json({ error: 'OTP expired. Please request a new verification code.' });
  }

  if (challenge.attempts >= challenge.max_attempts) {
    await recordSecurityEvent({
      eventType: 'ADMIN_OTP_LOCKOUT',
      severity: 'HIGH',
      attemptedEmail: email,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      path: req.originalUrl,
      details: { attempts: challenge.attempts },
    });
    return res.status(429).json({ error: 'Maximum OTP attempts exceeded. Please request a new OTP.' });
  }

  const expectedHash = hashSecretValue(`ADMIN:${email}:${otp}`);
  if (!safeTimingEqual(challenge.otp_hash, expectedHash)) {
    const nextCount = challenge.attempts + 1;
    await supabase
      .from('otp_verifications')
      .update({ attempts: nextCount })
      .eq('id', challenge.id);

    const isRepeated = nextCount >= 3;
    await recordSecurityEvent({
      eventType: nextCount >= challenge.max_attempts ? 'ADMIN_OTP_LOCKOUT' : 'ADMIN_OTP_INVALID',
      severity: isRepeated ? 'HIGH' : 'MEDIUM',
      attemptedEmail: email,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      path: req.originalUrl,
      details: {
        attempt: nextCount,
        reason: 'Incorrect 6-digit OTP',
      },
    });

    if (nextCount >= challenge.max_attempts) {
      return res.status(429).json({ error: 'Maximum OTP attempts exceeded. Please request a new OTP.' });
    }
    return res.status(401).json({ error: 'Invalid or expired OTP code.' });
  }

  await supabase
    .from('otp_verifications')
    .update({ verified_at: new Date().toISOString() })
    .eq('id', challenge.id);

  // If MFA is enabled for this admin, issue a short-lived MFA challenge before creating a session
  if (adminRecord.mfa_enabled && adminRecord.mfa_secret_enc) {
    const challengeToken = generateSessionToken();
    const challengeExpiresAt = new Date(Date.now() + config.mfaChallengeExpirySeconds * 1000).toISOString();

    const { error: mfaChallengeErr } = await supabase.from('otp_verifications').insert({
      purpose: 'ADMIN_MFA_CHALLENGE',
      email,
      otp_hash: hashSecretValue(`MFA_CHALLENGE:${challengeToken}`),
      max_attempts: config.otpMaxAttempts,
      expires_at: challengeExpiresAt,
      resend_available_at: new Date().toISOString(),
      ip_address: meta.ipAddress,
      user_agent: meta.userAgent,
      metadata: { adminId: adminRecord.id },
    });

    if (mfaChallengeErr) {
      return res.status(500).json({ error: 'Unable to initiate MFA verification challenge.' });
    }

    return res.json({
      ok: true,
      mfaRequired: true,
      challengeToken,
      message: 'Enter the 6-digit code from your authenticator app.',
    });
  }

  return issueAdminSession({
    req,
    res,
    adminRecord,
    meta,
    challengeId: challenge.id,
    mfaMethod: 'none',
  });
});

adminAuthRouter.post('/mfa/verify', async (req, res) => {
  if (!isSupabaseConfigured() || !config.adminEmail) {
    return res.status(503).json({ error: 'Database service is not configured.' });
  }

  const parsed = verifyMfaTotpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Enter a valid 6-digit authenticator code.' });
  }

  const meta = getClientMeta(req);
  const loaded = await loadPendingMfaChallenge(parsed.data.challengeToken, meta.ipAddress);
  if (!loaded.ok) {
    if ('retryAfterSec' in loaded && loaded.retryAfterSec) {
      res.setHeader('Retry-After', String(loaded.retryAfterSec));
    }
    return res.status(loaded.errorStatus).json({ error: loaded.error });
  }

  const { challenge, adminRecord } = loaded;
  const supabase = getSupabaseAdmin();

  let secret = '';
  try {
    secret = decryptSecret(adminRecord.mfa_secret_enc);
  } catch {
    return res.status(500).json({ error: 'Unable to verify MFA configuration.' });
  }

  const check = verifyTotpToken(secret, parsed.data.code, adminRecord.mfa_last_used_step);
  if (!check.valid) {
    const nextCount = challenge.attempts + 1;
    await supabase
      .from('otp_verifications')
      .update({ attempts: nextCount })
      .eq('id', challenge.id);

    await recordSecurityEvent({
      eventType: nextCount >= challenge.max_attempts ? 'ADMIN_MFA_LOCKOUT' : 'ADMIN_MFA_INVALID',
      severity: nextCount >= 3 ? 'HIGH' : 'MEDIUM',
      attemptedEmail: adminRecord.email,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      path: req.originalUrl,
      details: { attempt: nextCount, method: 'totp' },
    });

    if (nextCount >= challenge.max_attempts) {
      return res.status(429).json({ error: 'Maximum MFA attempts exceeded. Please sign in again.' });
    }
    return res.status(401).json({ error: 'Invalid or already-used authenticator code.' });
  }

  await Promise.all([
    supabase
      .from('otp_verifications')
      .update({ verified_at: new Date().toISOString() })
      .eq('id', challenge.id),
    supabase
      .from('admin_configs')
      .update({ mfa_last_used_step: check.step ?? null })
      .eq('id', adminRecord.id),
  ]);

  return issueAdminSession({
    req,
    res,
    adminRecord,
    meta,
    challengeId: challenge.id,
    mfaMethod: 'totp',
  });
});

adminAuthRouter.post('/mfa/backup-verify', async (req, res) => {
  if (!isSupabaseConfigured() || !config.adminEmail) {
    return res.status(503).json({ error: 'Database service is not configured.' });
  }

  const parsed = verifyMfaBackupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Enter a valid backup recovery code.' });
  }

  const meta = getClientMeta(req);
  const loaded = await loadPendingMfaChallenge(parsed.data.challengeToken, meta.ipAddress);
  if (!loaded.ok) {
    if ('retryAfterSec' in loaded && loaded.retryAfterSec) {
      res.setHeader('Retry-After', String(loaded.retryAfterSec));
    }
    return res.status(loaded.errorStatus).json({ error: loaded.error });
  }

  const { challenge, adminRecord } = loaded;
  const supabase = getSupabaseAdmin();
  const normalized = normalizeBackupCode(parsed.data.backupCode);
  const candidateHash = hashSecretValue(normalized);
  const existingHashes: string[] = Array.isArray(adminRecord.mfa_backup_codes_hash)
    ? adminRecord.mfa_backup_codes_hash
    : [];

  const matchIndex = existingHashes.findIndex((h) => typeof h === 'string' && safeTimingEqual(h, candidateHash));
  if (matchIndex === -1) {
    const nextCount = challenge.attempts + 1;
    await supabase
      .from('otp_verifications')
      .update({ attempts: nextCount })
      .eq('id', challenge.id);

    await recordSecurityEvent({
      eventType: nextCount >= challenge.max_attempts ? 'ADMIN_MFA_LOCKOUT' : 'ADMIN_MFA_INVALID',
      severity: nextCount >= 3 ? 'HIGH' : 'MEDIUM',
      attemptedEmail: adminRecord.email,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      path: req.originalUrl,
      details: { attempt: nextCount, method: 'backup_code' },
    });

    if (nextCount >= challenge.max_attempts) {
      return res.status(429).json({ error: 'Maximum MFA attempts exceeded. Please sign in again.' });
    }
    return res.status(401).json({ error: 'Invalid or already-used backup recovery code.' });
  }

  const remainingHashes = existingHashes.filter((_, idx) => idx !== matchIndex);

  await Promise.all([
    supabase
      .from('otp_verifications')
      .update({ verified_at: new Date().toISOString() })
      .eq('id', challenge.id),
    supabase
      .from('admin_configs')
      .update({ mfa_backup_codes_hash: remainingHashes })
      .eq('id', adminRecord.id),
  ]);

  return issueAdminSession({
    req,
    res,
    adminRecord,
    meta,
    challengeId: challenge.id,
    mfaMethod: 'backup_code',
  });
});

adminAuthRouter.get('/me', requireAdminAuth, async (req, res) => {
  const idleTimeoutSeconds = await getEffectiveAdminIdleTimeoutSeconds();
  res.json({
    authenticated: true,
    admin: req.admin,
    idleTimeoutSeconds,
  });
});

adminAuthRouter.post('/ping', requireAdminAuth, async (_req, res) => {
  const idleTimeoutSeconds = await getEffectiveAdminIdleTimeoutSeconds();
  res.json({
    ok: true,
    idleTimeoutSeconds,
  });
});

adminAuthRouter.post('/logout', async (req, res) => {
  const token = extractAdminToken(req);
  const meta = getClientMeta(req);
  if (token && isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const tokenHash = hashSecretValue(token);
    const { data: revoked } = await supabase
      .from('admin_sessions')
      .update({ revoked_at: new Date().toISOString() })
      .eq('token_hash', tokenHash)
      .select('email')
      .maybeSingle();

    if (revoked?.email) {
      await recordSecurityEvent({
        eventType: 'ADMIN_LOGOUT',
        severity: 'INFO',
        actorEmail: revoked.email,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        path: req.originalUrl,
      });
    }
  }
  clearAuthCookie(req, res, ADMIN_COOKIE_NAME);
  res.json({ ok: true });
});
