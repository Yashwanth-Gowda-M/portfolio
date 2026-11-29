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
  supabaseUrl: (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim(),
  supabaseAnonKey: (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim(),
  supabaseServiceRoleKey,
  adminEmail: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  resendApiKey: (process.env.RESEND_API_KEY || '').trim(),
  otpFromEmail: (process.env.OTP_FROM_EMAIL || '').trim(),
  securityFromEmail: (process.env.SECURITY_FROM_EMAIL || '').trim(),
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),

  // Derived & Operational Constants
  sessionSecret: deriveSessionSecret(supabaseServiceRoleKey),
  defaultSiteName: 'Portfolio',
  storageBucket: 'portfolio-assets',
  llmModel: 'gemini-4-hydrogen',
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

const REQUIRED_ENV_KEYS = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'ADMIN_EMAIL',
  'RESEND_API_KEY',
  'OTP_FROM_EMAIL',
  'SECURITY_FROM_EMAIL',
  'GEMINI_API_KEY',
] as const;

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

  for (const key of REQUIRED_ENV_KEYS) {
    if (!process.env[key] || !String(process.env[key]).trim()) {
      missing.push(key);
    }
  }

  if (config.supabaseUrl && !isValidHttpUrl(config.supabaseUrl)) {
    invalid.push('NEXT_PUBLIC_SUPABASE_URL (must be a valid http/https URL)');
  }
  if (config.adminEmail && !isValidEmailAddress(config.adminEmail)) {
    invalid.push('ADMIN_EMAIL (must be a valid email address)');
  }
  if (config.otpFromEmail && !isValidEmailAddress(config.otpFromEmail)) {
    invalid.push('OTP_FROM_EMAIL (must be a valid sender email address)');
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
    resendConfigured: Boolean(config.resendApiKey && config.otpFromEmail && config.securityFromEmail),
    otpEmailConfigured: Boolean(config.otpFromEmail),
    securityEmailConfigured: Boolean(config.resendApiKey && config.securityFromEmail),
    geminiConfigured: Boolean(config.geminiApiKey),
    adminConfigured: Boolean(config.adminEmail),
  };
}
