import crypto from 'node:crypto';
import type { Request } from 'express';

const runtimeFallbackSecret = crypto.randomBytes(32).toString('hex');

function parsePort(val: string | undefined, fallback: number): number {
  const n = Number.parseInt(val || '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function deriveSessionSecret(serviceRoleKey: string): string {
  if (!serviceRoleKey) return runtimeFallbackSecret;
  return crypto
    .createHmac('sha256', 'portfolio-session-hmac-v1')
    .update(serviceRoleKey)
    .digest('hex');
}

const supabaseServiceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

export const config = {
  // Runtime
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parsePort(process.env.PORT, 3000),

  // Required Application Environment Variables (no NEXT_PUBLIC_APP_URL required)
  supabaseUrl: (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').trim(),
  supabaseAnonKey: (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim(),
  supabaseServiceRoleKey,
  adminEmail: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  resendApiKey: (process.env.RESEND_API_KEY || '').trim(),
  otpFromEmail: (process.env.OTP_FROM_EMAIL || '').trim(),
  userVerifyEmail: (
    process.env.USER_VERIFY_EMAIL ||
    process.env.USER_VERIFY_MAIL ||
    process.env.USER_VERFY_MAIL ||
    ''
  ).trim(),
  securityFromEmail: (process.env.SECURITY_FROM_EMAIL || '').trim(),
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),

  // Derived & Operational Constants
  sessionSecret: deriveSessionSecret(supabaseServiceRoleKey),
  defaultSiteName: 'Portfolio',
  storageBucket: 'portfolio-assets',
  llmModel: 'gemini-4-hydrogen',
  llmFallbackModel: 'gemini-3.1-flash-lite',
  otpExpirySeconds: 300,
  otpResendCooldownSeconds: 60,
  otpMaxAttempts: 5,
  adminSessionMaxAgeSeconds: 86400,
  visitorSessionMaxAgeSeconds: 86400,
  escalationTimeoutSeconds: 300,
};

export function getRequestOrigin(req?: Request): string {
  if (req) {
    const xfHost = req.headers['x-forwarded-host'];
    const host = (Array.isArray(xfHost) ? xfHost[0] : xfHost || req.headers.host || '').split(',')[0].trim();
    const xfProto = req.headers['x-forwarded-proto'];
    const proto = (Array.isArray(xfProto) ? xfProto[0] : xfProto || req.protocol || 'https').split(',')[0].trim();
    if (host) {
      return `${proto === 'http' || proto === 'https' ? proto : 'https'}://${host}`;
    }
  }
  const vercelUrl = (process.env.VERCEL_URL || '').trim();
  if (vercelUrl) {
    return vercelUrl.startsWith('http') ? vercelUrl : `https://${vercelUrl}`;
  }
  return '';
}

export interface EnvValidationResult {
  valid: boolean;
  missing: string[];
  invalid: string[];
  summary: string;
}

const REQUIRED_ENV_GROUPS: Array<{ label: string; keys: string[] }> = [
  { label: 'NEXT_PUBLIC_SUPABASE_URL', keys: ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL'] },
  { label: 'NEXT_PUBLIC_SUPABASE_ANON_KEY', keys: ['NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_ANON_KEY'] },
  { label: 'SUPABASE_SERVICE_ROLE_KEY', keys: ['SUPABASE_SERVICE_ROLE_KEY'] },
  { label: 'ADMIN_EMAIL', keys: ['ADMIN_EMAIL'] },
  { label: 'RESEND_API_KEY', keys: ['RESEND_API_KEY'] },
  { label: 'OTP_FROM_EMAIL', keys: ['OTP_FROM_EMAIL'] },
  { label: 'USER_VERIFY_EMAIL', keys: ['USER_VERIFY_EMAIL', 'USER_VERIFY_MAIL', 'USER_VERFY_MAIL'] },
  { label: 'SECURITY_FROM_EMAIL', keys: ['SECURITY_FROM_EMAIL'] },
  { label: 'GEMINI_API_KEY', keys: ['GEMINI_API_KEY'] },
];

function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidEmailAddress(value: string): boolean {
  const emailMatch = value.match(/<([^<>]+)>/);
  const target = emailMatch ? emailMatch[1].trim() : value.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target);
}

export function validateRequiredEnv(): EnvValidationResult {
  const missing: string[] = [];
  const invalid: string[] = [];

  for (const group of REQUIRED_ENV_GROUPS) {
    const hasValue = group.keys.some((k) => Boolean(process.env[k] && String(process.env[k]).trim()));
    if (!hasValue) {
      missing.push(group.label);
    }
  }

  const runtimeSupabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || config.supabaseUrl || '').trim();
  if (runtimeSupabaseUrl && !isValidHttpUrl(runtimeSupabaseUrl)) {
    invalid.push('NEXT_PUBLIC_SUPABASE_URL (must be a valid http/https URL)');
  }
  if (config.adminEmail && !isValidEmailAddress(config.adminEmail)) {
    invalid.push('ADMIN_EMAIL (must be a valid email address)');
  }
  if (config.otpFromEmail && !isValidEmailAddress(config.otpFromEmail)) {
    invalid.push('OTP_FROM_EMAIL (must be a valid sender email address)');
  }
  if (config.userVerifyEmail && !isValidEmailAddress(config.userVerifyEmail)) {
    invalid.push('USER_VERIFY_EMAIL (must be a valid sender email address)');
  }
  if (config.securityFromEmail && !isValidEmailAddress(config.securityFromEmail)) {
    invalid.push('SECURITY_FROM_EMAIL (must be a valid sender email address)');
  }

  const parts: string[] = [];
  if (missing.length > 0) parts.push(`Missing required env vars: ${missing.join(', ')}`);
  if (invalid.length > 0) parts.push(`Invalid env vars: ${invalid.join('; ')}`);

  return {
    valid: missing.length === 0 && invalid.length === 0,
    missing,
    invalid,
    summary: parts.length > 0 ? parts.join(' | ') : 'All required environment variables are valid.',
  };
}

export function logStartupEnvValidation(): EnvValidationResult {
  const result = validateRequiredEnv();
  if (!result.valid) {
    console.error(`[ENV VALIDATION] ${result.summary}`);
  }
  return result;
}

export function getIntegrationStatus() {
  return {
    supabaseConfigured: Boolean(config.supabaseUrl && config.supabaseServiceRoleKey),
    supabaseAuthConfigured: Boolean(config.supabaseUrl && config.supabaseAnonKey && config.supabaseServiceRoleKey),
    supabaseRealtimeConfigured: Boolean(config.supabaseUrl && config.supabaseAnonKey),
    resendConfigured: Boolean(
      config.resendApiKey && config.otpFromEmail && config.userVerifyEmail && config.securityFromEmail
    ),
    otpEmailConfigured: Boolean(config.otpFromEmail),
    userVerifyEmailConfigured: Boolean(config.userVerifyEmail),
    securityEmailConfigured: Boolean(config.resendApiKey && config.securityFromEmail),
    geminiConfigured: Boolean(config.geminiApiKey),
    adminConfigured: Boolean(config.adminEmail),
  };
}
