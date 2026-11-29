import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { config } from './config.js';
import { getSupabaseAdmin, isSupabaseConfigured } from './supabase.js';

export const ADMIN_COOKIE_NAME = 'admin_session';
export const VISITOR_COOKIE_NAME = 'visitor_session';

export interface AuthenticatedAdmin {
  sessionId: string;
  adminId: string;
  email: string;
  displayName: string;
  role: string;
}

export interface AuthenticatedVisitor {
  sessionId: string;
  fullName: string;
  visitorCategory: string;
  profileSource: string;
  mobileCountryCode: string;
  mobileNumber: string;
  email: string;
  status: 'AI_ACTIVE' | 'WAITING_FOR_ADMIN' | 'ADMIN_TAKEOVER' | 'CLOSED';
  escalationStatus: string;
  escalationDeadlineAt: string | null;
  unreadAdminCount: number;
}

declare global {
  namespace Express {
    interface Request {
      admin?: AuthenticatedAdmin;
      visitor?: AuthenticatedVisitor;
    }
  }
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashSecretValue(value: string): string {
  return crypto.createHmac('sha256', config.sessionSecret).update(value).digest('hex');
}

export function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getClientMeta(req: Request) {
  const fwd = req.headers['x-forwarded-for'];
  const ip = Array.isArray(fwd)
    ? fwd[0]
    : typeof fwd === 'string'
      ? fwd.split(',')[0].trim()
      : req.socket?.remoteAddress || '';
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 500);
  return {
    ipAddress: ip.slice(0, 100),
    userAgent,
  };
}

// Sliding-window in-memory rate limiter (complemented by DB checks on OTP cooldowns)
const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const timestamps = (rateBuckets.get(key) || []).filter((ts) => ts > cutoff);
  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(key, timestamps);
    return { allowed: false, retryAfterSec };
  }
  timestamps.push(now);
  rateBuckets.set(key, timestamps);
  if (rateBuckets.size > 5000) {
    for (const [k, list] of rateBuckets.entries()) {
      if (list.length === 0 || list[list.length - 1] <= cutoff) {
        rateBuckets.delete(k);
      }
    }
  }
  return { allowed: true, retryAfterSec: 0 };
}

function isHttpsRequest(req: Request): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || xfProto.includes('https') || Boolean(process.env.VERCEL_URL);
}

export function setAuthCookie(req: Request, res: Response, name: string, token: string, maxAgeSeconds: number) {
  const isHttps = isHttpsRequest(req);
  const parts = [
    `${name}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearAuthCookie(req: Request, res: Response, name: string) {
  const isHttps = isHttpsRequest(req);
  const parts = [`${name}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function verifyCsrfOrigin(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const requestedWith = req.headers['x-requested-with'];
  if (origin && host) {
    try {
      const originHost = new URL(String(origin)).host;
      const expectedHosts = String(host)
        .split(',')
        .map((h) => h.trim());
      if (expectedHosts.includes(originHost)) {
        return next();
      }
    } catch {
      return res.status(403).json({ error: 'Invalid request origin' });
    }
    return res.status(403).json({ error: 'Cross-origin request blocked' });
  }
  if (requestedWith === 'XMLHttpRequest' || req.headers.authorization?.startsWith('Bearer ')) {
    return next();
  }
  return next();
}

export async function recordSecurityEvent(params: {
  eventType: string;
  severity: 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  attemptedEmail?: string;
  actorEmail?: string;
  ipAddress?: string;
  userAgent?: string;
  path?: string;
  details?: Record<string, unknown>;
  notificationSent?: boolean;
}) {
  if (!isSupabaseConfigured()) return null;
  try {
    const supabase = getSupabaseAdmin();
    const { data } = await supabase
      .from('security_events')
      .insert({
        event_type: params.eventType,
        severity: params.severity,
        attempted_email: params.attemptedEmail || '',
        actor_email: params.actorEmail || '',
        ip_address: params.ipAddress || '',
        user_agent: params.userAgent || '',
        path: params.path || '',
        details: params.details || {},
        notification_sent: Boolean(params.notificationSent),
      })
      .select()
      .single();
    return data;
  } catch (err) {
    console.error('Failed to record security event:', err);
    return null;
  }
}

export function extractAdminToken(req: Request): string | null {
  const cookieToken = req.cookies?.[ADMIN_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.length > 10) {
    return cookieToken;
  }
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return null;
}

export function extractVisitorToken(req: Request): string | null {
  const cookieToken = req.cookies?.[VISITOR_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.length > 10) {
    return cookieToken;
  }
  const headerToken = req.headers['x-visitor-token'];
  if (typeof headerToken === 'string' && headerToken.length > 10) {
    return headerToken;
  }
  return null;
}

export async function verifyAdminToken(rawToken: string): Promise<AuthenticatedAdmin | null> {
  if (!isSupabaseConfigured() || !rawToken) return null;
  const tokenHash = hashSecretValue(rawToken);
  const supabase = getSupabaseAdmin();
  const { data: session, error } = await supabase
    .from('admin_sessions')
    .select('id, admin_id, email, expires_at, revoked_at, admin_configs!inner(id, email, display_name, role, is_active)')
    .eq('token_hash', tokenHash)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();

  if (error || !session) return null;

  const adminCfg = Array.isArray(session.admin_configs)
    ? session.admin_configs[0]
    : (session.admin_configs as { id: string; email: string; display_name: string; role: string; is_active: boolean } | null);

  if (!adminCfg || !adminCfg.is_active) return null;

  if (!config.adminEmail || adminCfg.email.toLowerCase() !== config.adminEmail) {
    return null;
  }

  await supabase
    .from('admin_sessions')
    .update({ last_seen_at: new Date().toISOString() })
    .eq('id', session.id);

  return {
    sessionId: session.id,
    adminId: adminCfg.id,
    email: adminCfg.email,
    displayName: adminCfg.display_name,
    role: adminCfg.role,
  };
}

export async function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const token = extractAdminToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Administrator authentication required.' });
    }
    if (!isSupabaseConfigured()) {
      return res.status(503).json({ error: 'Supabase is not configured on the server.' });
    }
    const admin = await verifyAdminToken(token);
    if (!admin) {
      clearAuthCookie(req, res, ADMIN_COOKIE_NAME);
      return res.status(401).json({ error: 'Administrator session is invalid or expired.' });
    }
    req.admin = admin;
    return next();
  } catch (err) {
    console.error('Admin auth error:', err);
    return res.status(500).json({ error: 'Authentication verification failed.' });
  }
}

export async function verifyVisitorToken(rawToken: string): Promise<AuthenticatedVisitor | null> {
  if (!isSupabaseConfigured() || !rawToken) return null;
  const tokenHash = hashSecretValue(rawToken);
  const supabase = getSupabaseAdmin();
  const { data: vs, error } = await supabase
    .from('visitor_sessions')
    .select('*')
    .eq('session_token_hash', tokenHash)
    .eq('is_verified', true)
    .maybeSingle();

  if (error || !vs) return null;
  return {
    sessionId: vs.id,
    fullName: vs.full_name,
    visitorCategory: vs.visitor_category,
    profileSource: vs.profile_source,
    mobileCountryCode: vs.mobile_country_code,
    mobileNumber: vs.mobile_number,
    email: vs.email,
    status: vs.status,
    escalationStatus: vs.escalation_status,
    escalationDeadlineAt: vs.escalation_deadline_at,
    unreadAdminCount: vs.unread_admin_count || 0,
  };
}

export async function requireVisitorAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const token = extractVisitorToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Visitor identity verification required.' });
    }
    if (!isSupabaseConfigured()) {
      return res.status(503).json({ error: 'Database service unavailable.' });
    }
    const visitor = await verifyVisitorToken(token);
    if (!visitor) {
      clearAuthCookie(req, res, VISITOR_COOKIE_NAME);
      return res.status(401).json({ error: 'Visitor session expired or invalid. Please verify again.' });
    }
    req.visitor = visitor;
    return next();
  } catch (err) {
    console.error('Visitor auth error:', err);
    return res.status(500).json({ error: 'Visitor verification check failed.' });
  }
}

export function sanitizeExternalUrl(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('mailto:') || trimmed.startsWith('tel:')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}
