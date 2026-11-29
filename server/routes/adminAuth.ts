import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import {
  createSupabaseAuthClient,
  getSupabaseAdmin,
  isSupabaseAuthConfigured,
  isSupabaseConfigured,
} from '../supabase.js';
import {
  ADMIN_COOKIE_NAME,
  checkRateLimit,
  clearAuthCookie,
  extractAdminToken,
  generateSessionToken,
  getClientMeta,
  hashSecretValue,
  recordSecurityEvent,
  requireAdminAuth,
  setAuthCookie,
} from '../security.js';
import { sendSecurityAlertEmail } from '../email.js';
import { broadcastToAdmins } from '../realtime.js';

export const adminAuthRouter = Router();

const requestOtpSchema = z.object({
  email: z.string().trim().email().max(254),
});

const verifyOtpSchema = z.object({
  email: z.string().trim().email().max(254),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
});

// Track per-admin resend cooldown and failed OTP counters in memory + Supabase security_events
const lastAdminOtpSentAt = new Map<string, number>();
const failedOtpCounters = new Map<string, { count: number; resetAt: number }>();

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
  if (!isSupabaseAuthConfigured() || !config.adminEmail) {
    return res.status(503).json({
      error:
        'Administrator authentication is not configured. Ensure NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, and ADMIN_EMAIL are set.',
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

  // Authorized admin email rate-limiting & resend cooldown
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

  const lastSent = lastAdminOtpSentAt.get(email) || 0;
  const elapsedSec = Math.floor((Date.now() - lastSent) / 1000);
  if (lastSent > 0 && elapsedSec < config.otpResendCooldownSeconds) {
    const waitSec = config.otpResendCooldownSeconds - elapsedSec;
    return res.status(429).json({
      error: `Please wait ${waitSec}s before requesting another OTP.`,
      retryAfterSeconds: waitSec,
    });
  }

  const adminRecord = await ensureAuthorizedAdminRecords(email);
  if (!adminRecord || !adminRecord.is_active) {
    return res.status(403).json({
      error: 'You are not allowed to access the administrator portal.',
    });
  }

  const authClient = createSupabaseAuthClient();

  // Send OTP through Supabase Auth (configured with Resend SMTP -> From: OTP_FROM_EMAIL)
  let { error: otpError } = await authClient.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: false,
    },
  });

  // If the authorized admin user has not yet been provisioned in auth.users (and public signups are disabled),
  // provision ONLY this verified ADMIN_EMAIL server-side via Service Role and re-send OTP.
  if (
    otpError &&
    /signups not allowed|user not found|not found/i.test(otpError.message)
  ) {
    const supabaseAdmin = getSupabaseAdmin();
    const { error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { role: 'SUPER_ADMIN' },
    });
    if (createErr && !/already been registered|already exists/i.test(createErr.message)) {
      return res.status(503).json({
        error: `Unable to provision administrator account in Supabase Auth: ${createErr.message}`,
      });
    }
    const retry = await authClient.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: false,
      },
    });
    otpError = retry.error;
  }

  if (otpError) {
    await recordSecurityEvent({
      eventType: 'ADMIN_OTP_DELIVERY_FAILED',
      severity: 'MEDIUM',
      actorEmail: email,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      path: req.originalUrl,
      details: { message: otpError.message },
    });
    return res.status(503).json({
      error: `Unable to dispatch Admin OTP via Supabase Auth SMTP: ${otpError.message}`,
    });
  }

  lastAdminOtpSentAt.set(email, Date.now());
  failedOtpCounters.delete(email);

  await recordSecurityEvent({
    eventType: 'ADMIN_OTP_SENT',
    severity: 'INFO',
    actorEmail: email,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    path: req.originalUrl,
    details: { provider: 'supabase_auth_resend_smtp' },
  });

  return res.json({
    ok: true,
    expiresInSeconds: config.otpExpirySeconds,
    resendCooldownSeconds: config.otpResendCooldownSeconds,
    message: 'Verification OTP sent to your registered administrator email.',
  });
});

adminAuthRouter.post('/verify-otp', async (req, res) => {
  if (!isSupabaseAuthConfigured() || !config.adminEmail) {
    return res.status(503).json({ error: 'Supabase Auth is not configured.' });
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

  // Enforce per-email lockout after consecutive wrong OTPs
  const counter = failedOtpCounters.get(email);
  if (counter && counter.resetAt > Date.now() && counter.count >= config.otpMaxAttempts) {
    await recordSecurityEvent({
      eventType: 'ADMIN_OTP_LOCKOUT',
      severity: 'HIGH',
      attemptedEmail: email,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      path: req.originalUrl,
      details: { attempts: counter.count },
    });
    return res.status(429).json({ error: 'Maximum OTP attempts exceeded. Please request a new OTP.' });
  }

  const adminRecord = await ensureAuthorizedAdminRecords(email);
  if (!adminRecord || !adminRecord.is_active) {
    return res.status(403).json({ error: 'You are not allowed to access the administrator portal.' });
  }

  // Verify OTP directly with Supabase Auth
  const authClient = createSupabaseAuthClient();
  const { data: authData, error: verifyError } = await authClient.auth.verifyOtp({
    email,
    token: otp,
    type: 'email',
  });

  if (
    verifyError ||
    !authData.user ||
    !authData.user.email ||
    authData.user.email.toLowerCase() !== config.adminEmail
  ) {
    const prev = counter && counter.resetAt > Date.now() ? counter.count : 0;
    const nextCount = prev + 1;
    failedOtpCounters.set(email, {
      count: nextCount,
      resetAt: Date.now() + 15 * 60 * 1000,
    });

    const isRepeated = nextCount >= 3;
    const secEvent = await recordSecurityEvent({
      eventType: nextCount >= config.otpMaxAttempts ? 'ADMIN_OTP_LOCKOUT' : 'ADMIN_OTP_INVALID',
      severity: isRepeated ? 'HIGH' : 'MEDIUM',
      attemptedEmail: email,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      path: req.originalUrl,
      details: {
        attempt: nextCount,
        reason: verifyError?.message || 'OTP verification failed',
      },
    });

    if (secEvent && isRepeated) {
      broadcastToAdmins('security:alert', secEvent);
    }

    if (nextCount >= config.otpMaxAttempts) {
      return res.status(429).json({ error: 'Maximum OTP attempts exceeded. Please request a new OTP.' });
    }
    return res.status(401).json({ error: 'Invalid or expired OTP code.' });
  }

  failedOtpCounters.delete(email);
  lastAdminOtpSentAt.delete(email);

  // Create secure DB-backed session
  const supabase = getSupabaseAdmin();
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
    details: { supabaseUserId: authData.user.id },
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
