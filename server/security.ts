import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { config } from './config.js';
import { getSupabaseAdmin, isSupabaseConfigured } from './supabase.js';

export const ADMIN_COOKIE_NAME = 'admin_session';

export interface AuthenticatedAdmin {
  sessionId: string;
  adminId: string;
  email: string;
  displayName: string;
  role: string;
}

declare global {
  namespace Express {
    interface Request {
      admin?: AuthenticatedAdmin;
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

function sanitizeHostHeader(raw: string | string[] | undefined): string {
  const val = (Array.isArray(raw) ? raw[0] : raw || '').split(',')[0].trim().toLowerCase();
  if (!val || !/^[a-z0-9.-]+(:\d{1,5})?$/.test(val)) return '';
  return val;
}

function getExpectedRequestOrigins(req: Request): string[] {
  const origins = new Set<string>();
  const directHost = sanitizeHostHeader(req.headers.host);
  const xfHost = sanitizeHostHeader(req.headers['x-forwarded-host']);
  const xfProtoRaw = (Array.isArray(req.headers['x-forwarded-proto'])
    ? req.headers['x-forwarded-proto'][0]
    : req.headers['x-forwarded-proto'] || ''
  )
    .split(',')[0]
    .trim()
    .toLowerCase();
  const inferredProto = xfProtoRaw === 'http' || xfProtoRaw === 'https'
    ? xfProtoRaw
    : req.secure
      ? 'https'
      : 'http';

  const hosts = [directHost, xfHost].filter(Boolean);
  for (const h of hosts) {
    origins.add(`${inferredProto}://${h}`);
    if (process.env.VERCEL_URL || xfProtoRaw === 'https') {
      origins.add(`https://${h}`);
    }
  }
  const vercelUrl = (process.env.VERCEL_URL || '').trim().toLowerCase();
  if (vercelUrl) {
    const normalized = vercelUrl.startsWith('http') ? vercelUrl : `https://${vercelUrl}`;
    try {
      origins.add(new URL(normalized).origin);
    } catch {
      // ignore invalid VERCEL_URL
    }
  }
  return Array.from(origins);
}

export function getClientMeta(req: Request) {
  // Rely on Express trust proxy (set to 1) via req.ip instead of unconditionally parsing raw X-Forwarded-For
  const trustedIp = typeof req.ip === 'string' && req.ip.trim() ? req.ip.trim() : '';
  const fallbackIp = req.socket?.remoteAddress || '';
  const ip = trustedIp || fallbackIp;
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 500);
  return {
    ipAddress: ip.slice(0, 100),
    userAgent,
  };
}

// Sliding-window in-memory rate limiter (L1 guard + graceful fallback when DB RPC is unavailable)
const rateBuckets = new Map<string, number[]>();
let distributedRateWarned = false;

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

export async function checkDistributedRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  // Fast in-memory L1 protection
  const local = checkRateLimit(key, maxRequests, windowMs);
  if (!local.allowed) {
    return local;
  }

  if (!isSupabaseConfigured()) {
    return local;
  }

  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc('consume_rate_limit', {
      p_bucket_key: key.slice(0, 256),
      p_max_requests: maxRequests,
      p_window_seconds: windowSeconds,
    });

    if (error) {
      if (!distributedRateWarned) {
        distributedRateWarned = true;
        console.warn('[RATE LIMIT] Distributed RPC unavailable; falling back to in-memory limiter.');
      }
      return local;
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (row && typeof row === 'object' && 'allowed' in row) {
      const allowed = Boolean((row as { allowed?: unknown }).allowed);
      const retryRaw = Number((row as { retry_after_seconds?: unknown }).retry_after_seconds || 0);
      return {
        allowed,
        retryAfterSec: allowed ? 0 : Math.max(1, Number.isFinite(retryRaw) ? retryRaw : windowSeconds),
      };
    }
  } catch {
    if (!distributedRateWarned) {
      distributedRateWarned = true;
      console.warn('[RATE LIMIT] Distributed RPC error; falling back to in-memory limiter.');
    }
  }
  return local;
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
  const expectedOrigins = getExpectedRequestOrigins(req);
  const originHeader = req.headers.origin;
  const refererHeader = req.headers.referer;

  // Safe CORS policy: never emit wildcard ACAO; echo only exact trusted origins with Vary: Origin
  if (typeof originHeader === 'string' && originHeader.trim()) {
    try {
      const parsedOrigin = new URL(originHeader.trim()).origin;
      if (expectedOrigins.includes(parsedOrigin)) {
        res.setHeader('Vary', 'Origin');
      }
    } catch {
      // handled below for state-changing requests
    }
  }

  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }

  const requestedWith = String(req.headers['x-requested-with'] || '');
  const hasBearerAuth = typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ');
  const hasAdminCookie = typeof req.cookies?.[ADMIN_COOKIE_NAME] === 'string' && req.cookies[ADMIN_COOKIE_NAME].length > 0;
  const isAdminRoute = req.originalUrl.startsWith('/api/admin');

  // 1. Strict complete-origin validation (protocol + hostname + port) whenever Origin header is present
  if (typeof originHeader === 'string' && originHeader.trim()) {
    try {
      const parsedOrigin = new URL(originHeader.trim()).origin;
      if (expectedOrigins.includes(parsedOrigin)) {
        return next();
      }
      return res.status(403).json({ error: 'Cross-origin request blocked.' });
    } catch {
      return res.status(403).json({ error: 'Invalid request origin.' });
    }
  }

  // 2. If Origin is missing, check Referer complete origin if present
  if (typeof refererHeader === 'string' && refererHeader.trim()) {
    try {
      const parsedReferer = new URL(refererHeader.trim()).origin;
      if (!expectedOrigins.includes(parsedReferer)) {
        return res.status(403).json({ error: 'Cross-origin request blocked.' });
      }
      return next();
    } catch {
      return res.status(403).json({ error: 'Invalid request referrer.' });
    }
  }

  // 3. Explicit CSRF header or Bearer auth (cannot be sent cross-site without CORS preflight)
  if (requestedWith === 'XMLHttpRequest' || hasBearerAuth) {
    return next();
  }

  // 4. Reject cookie-authenticated admin state-changing requests missing both Origin/Referer and CSRF header
  if (hasAdminCookie && isAdminRoute) {
    return res.status(403).json({ error: 'CSRF validation failed: missing request origin.' });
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

const IDLE_TIMEOUT_CACHE_TTL_MS = 30 * 1000;
let cachedIdleTimeoutSeconds: number | null = null;
let cachedIdleTimeoutAt = 0;

export function setCachedAdminIdleTimeoutSeconds(seconds: number) {
  if (Number.isFinite(seconds) && seconds >= 60 && seconds <= 86400) {
    cachedIdleTimeoutSeconds = Math.round(seconds);
    cachedIdleTimeoutAt = Date.now();
  }
}

export async function getEffectiveAdminIdleTimeoutSeconds(): Promise<number> {
  if (cachedIdleTimeoutSeconds !== null && Date.now() - cachedIdleTimeoutAt < IDLE_TIMEOUT_CACHE_TTL_MS) {
    return cachedIdleTimeoutSeconds;
  }
  const fallback = config.adminSessionIdleTimeoutSeconds;
  if (!isSupabaseConfigured()) return fallback;
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('website_configs')
      .select('admin_idle_timeout_minutes')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !data) {
      cachedIdleTimeoutSeconds = fallback;
      cachedIdleTimeoutAt = Date.now();
      return fallback;
    }

    const mins = Number((data as { admin_idle_timeout_minutes?: unknown }).admin_idle_timeout_minutes);
    if (Number.isFinite(mins) && mins >= 1 && mins <= 1440) {
      const secs = Math.round(mins) * 60;
      cachedIdleTimeoutSeconds = secs;
      cachedIdleTimeoutAt = Date.now();
      return secs;
    }
  } catch {
    // Column not migrated yet or transient error; fall back to default
  }
  cachedIdleTimeoutSeconds = fallback;
  cachedIdleTimeoutAt = Date.now();
  return fallback;
}

export function isAdminSessionIdleExpired(
  lastSeenAt: string | null | undefined,
  createdAt?: string | null,
  nowMs = Date.now(),
  idleTimeoutSeconds = config.adminSessionIdleTimeoutSeconds
): boolean {
  const idleMs = Math.max(60, idleTimeoutSeconds) * 1000;
  const referenceIso = lastSeenAt || createdAt;
  if (!referenceIso) return true;
  const lastSeenMs = new Date(referenceIso).getTime();
  if (!Number.isFinite(lastSeenMs)) return true;
  return nowMs - lastSeenMs >= idleMs;
}

export async function verifyAdminToken(rawToken: string): Promise<AuthenticatedAdmin | null> {
  if (!isSupabaseConfigured() || !rawToken) return null;
  const tokenHash = hashSecretValue(rawToken);
  const supabase = getSupabaseAdmin();
  const { data: session, error } = await supabase
    .from('admin_sessions')
    .select('id, admin_id, email, expires_at, revoked_at, last_seen_at, created_at, admin_configs!inner(id, email, display_name, role, is_active)')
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

  const idleTimeoutSeconds = await getEffectiveAdminIdleTimeoutSeconds();
  if (isAdminSessionIdleExpired(session.last_seen_at, session.created_at, Date.now(), idleTimeoutSeconds)) {
    await supabase
      .from('admin_sessions')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', session.id)
      .is('revoked_at', null);

    await recordSecurityEvent({
      eventType: 'ADMIN_SESSION_IDLE_TIMEOUT',
      severity: 'INFO',
      actorEmail: adminCfg.email,
      details: {
        sessionId: session.id,
        idleTimeoutSeconds,
      },
    });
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
