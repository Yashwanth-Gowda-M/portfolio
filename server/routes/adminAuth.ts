import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { getSupabaseAdmin, isSupabaseConfigured } from '../supabase.js';
import {
  ADMIN_COOKIE_NAME,
  checkRateLimit,
  clearAuthCookie,
  extractAdminToken,
  generateOtpCode,
  generateSessionToken,
  getClientMeta,
  hashSecretValue,
  recordSecurityEvent,
  requireAdminAuth,
  safeTimingEqual,
  setAuthCookie,
} from '../security.js';
import { EmailTemplates, sendResendEmail, sendSecurityAlertEmail } from '../email.js';
import { broadcastToAdmins } from '../realtime.js';

export const adminAuthRouter = Router();

const requestOtpSchema = z.object({
  email: z.string().trim().email().max(254),
});

const verifyOtpSchema = z.object({
  email: z.string().trim().email().max(254),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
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
  const ipAlertLimit = checkRateLimit(`sec-alert-ip:${params.ipAddress}`, 8, 15 * 60 * 1000);
  const pairAlertLimit = checkRateLimit(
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

  const secEvent = await recordSecurityEvent({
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

  if (secEvent) {
    broadcastToAdmins('security:alert', secEvent);
  }
}

adminAuthRouter.post('/request-otp', async (req, res) => {
  if (!isSupabaseConfigured() || !config.adminEmail) {
    return res.status(503).json({
      error:
        'Administrator authentication is not configured. Ensure SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and ADMIN_EMAIL are set.',
    });
  }

  if (!config.resendApiKey || !config.otpFromEmail) {
    return res.status(503).json({
      error: 'Resend email delivery is not configured. Ensure RESEND_API_KEY and OTP_FROM_EMAIL are set.',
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

    const ipRate = checkRateLimit(`admin-unauth-ip:${meta.ipAddress}`, 20, 15 * 60 * 1000);
    if (!ipRate.allowed) {
      return res.status(429).json({
        error: `Too many failed attempts from this IP. Retry in ${ipRate.retryAfterSec}s.`,
      });
    }

    return res.status(403).json({
      error: 'You are not allowed to access the administrator portal.',
    });
  }

  // Authorized admin email rate-limiting & DB-backed resend cooldown
  const ipRate = checkRateLimit(`admin-otp-ip:${meta.ipAddress}`, 10, 15 * 60 * 1000);
  if (!ipRate.allowed) {
    return res.status(429).json({
      error: `Too many requests from this IP. Retry in ${ipRate.retryAfterSec}s.`,
    });
  }

  const emailRate = checkRateLimit(`admin-otp-email:${email}`, 5, 15 * 60 * 1000);
  if (!emailRate.allowed) {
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

    return res.status(503).json({
      error: `Unable to send Admin OTP via Resend (${config.otpFromEmail}): ${mailRes.error || 'Delivery failed'}`,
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

  const ipRate = checkRateLimit(`admin-verify-ip:${meta.ipAddress}`, 15, 15 * 60 * 1000);
  if (!ipRate.allowed) {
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
    const secEvent = await recordSecurityEvent({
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

    if (secEvent && isRepeated) {
      broadcastToAdmins('security:alert', secEvent);
    }

    if (nextCount >= challenge.max_attempts) {
      return res.status(429).json({ error: 'Maximum OTP attempts exceeded. Please request a new OTP.' });
    }
    return res.status(401).json({ error: 'Invalid or expired OTP code.' });
  }

  await supabase
    .from('otp_verifications')
    .update({ verified_at: new Date().toISOString() })
    .eq('id', challenge.id);

  // Create secure DB-backed session
  const rawToken = generateSessionToken();
  const tokenHash = hashSecretValue(rawToken);
  const expiresAt = new Date(Date.now() + config.adminSessionMaxAgeSeconds * 1000).toISOString();

  const { error: sessErr } = await supabase.from('admin_sessions').insert({
    admin_id: adminRecord.id,
    email,
    token_hash: tokenHash,
    ip_address: meta.ipAddress,
    user_agent: meta.userAgent,
    expires_at: expiresAt,
  });

  if (sessErr) {
    return res.status(500).json({ error: 'Failed to create administrator session.' });
  }

  await supabase
    .from('admin_configs')
    .update({ last_login_at: new Date().toISOString() })
    .eq('id', adminRecord.id);

  await recordSecurityEvent({
    eventType: 'ADMIN_LOGIN_SUCCESS',
    severity: 'INFO',
    actorEmail: email,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    path: req.originalUrl,
    details: { challengeId: challenge.id, provider: 'resend' },
  });

  setAuthCookie(req, res, ADMIN_COOKIE_NAME, rawToken, config.adminSessionMaxAgeSeconds);

  return res.json({
    ok: true,
    admin: {
      email: adminRecord.email,
      displayName: adminRecord.display_name,
      role: adminRecord.role,
    },
  });
});

adminAuthRouter.get('/me', requireAdminAuth, (req, res) => {
  res.json({
    authenticated: true,
    admin: req.admin,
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
