import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { verifyCsrfOrigin } from './security.js';
import { contactRouter } from './routes/contact.js';
import { publicRouter } from './routes/public.js';
import { adminAuthRouter } from './routes/adminAuth.js';
import { adminCmsRouter } from './routes/adminCms.js';
import { adminOpsRouter } from './routes/adminOps.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      frameguard: false,
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use(cookieParser());
  const globalJsonParser = express.json({ limit: '8mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/contact') return next();
    return globalJsonParser(req, res, next);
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
    console.error('Unhandled server error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
