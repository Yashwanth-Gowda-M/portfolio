import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { config } from './config.js';
import { verifyCsrfOrigin } from './security.js';
import { contactRouter } from './routes/contact.js';
import { publicRouter } from './routes/public.js';
import { adminAuthRouter } from './routes/adminAuth.js';
import { adminCmsRouter } from './routes/adminCms.js';
import { adminOpsRouter } from './routes/adminOps.js';

function getSupabaseOrigin(): string | null {
  if (!config.supabaseUrl) return null;
  try {
    return new URL(config.supabaseUrl).origin;
  } catch {
    return null;
  }
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const isProd = config.nodeEnv === 'production' || Boolean(process.env.VERCEL);
  const supabaseOrigin = getSupabaseOrigin();
  const connectSources = ["'self'", 'https://*.supabase.co'];
  if (supabaseOrigin && !connectSources.includes(supabaseOrigin)) {
    connectSources.push(supabaseOrigin);
  }

  // Request correlation ID for sanitized server-side tracing
  app.use((req, res, next) => {
    const incoming = String(req.headers['x-request-id'] || '').trim();
    const requestId = /^[a-zA-Z0-9_-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  });

  app.use(
    helmet({
      // Framing controlled via CSP frame-ancestors so Google AI Studio preview iframe remains compatible
      frameguard: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      xContentTypeOptions: true,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      hsts: isProd
        ? { maxAge: 31536000, includeSubDomains: true }
        : false,
      contentSecurityPolicy: {
        // Deployed in Report-Only mode first to prevent breaking legitimate inline styles/themes/previews
        reportOnly: true,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'sha256-XDJ0cXTdkqm2YSK2kb4AKLW12SRQ4kHf93e3BozDWBk='"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          connectSrc: connectSources,
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: [
            "'self'",
            'https://*.google.com',
            'https://aistudio.google.com',
            'https://*.googleusercontent.com',
            'https://*.run.app',
          ],
        },
      },
    })
  );

  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    next();
  });

  // Ensure authenticated administrative API responses are never cached by browsers or intermediaries
  app.use('/api/admin', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  app.use(cookieParser());

  // Scope large JSON body limit strictly to image upload endpoint
  const defaultJsonParser = express.json({ limit: '512kb' });
  const uploadJsonParser = express.json({ limit: '8mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/contact') return next();
    if (req.path === '/api/admin/cms/upload-image') return uploadJsonParser(req, res, next);
    return defaultJsonParser(req, res, next);
  });

  app.use('/api', verifyCsrfOrigin);

  app.use('/api', publicRouter);
  app.use('/api', contactRouter);
  app.use('/api/admin/auth', adminAuthRouter);
  app.use('/api/admin/cms', adminCmsRouter);
  app.use('/api/admin', adminOpsRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const bodyErr = err && typeof err === 'object' ? (err as { type?: string; status?: number; message?: string }) : null;
    if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413) {
      return res.status(413).json({ error: 'Request payload is too large.' });
    }
    if (bodyErr?.type === 'entity.parse.failed' || bodyErr?.status === 400) {
      return res.status(400).json({ error: 'Invalid JSON request payload.' });
    }
    const requestId = String(res.locals.requestId || 'unknown');
    console.error(`[${requestId}] Unhandled server error:`, bodyErr?.message || 'Unexpected error');
    res.status(500).json({ error: 'Internal server error.', requestId });
  });

  return app;
}
