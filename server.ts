import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { createApp } from './server/app.js';
import { config, logStartupEnvValidation } from './server/config.js';

async function bootstrap() {
  logStartupEnvValidation();
  const app = createApp();
  const server = http.createServer(app);

  const rootDir = import.meta.dirname;
  const distPublicDir = path.join(rootDir, 'dist', 'public');
  const isProd = config.nodeEnv === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      root: rootDir,
      server: { middlewareMode: true, hmr: false },
      appType: 'custom',
    });

    app.use(vite.middlewares);

    app.get(['/AdminLogin', /^\/admin(\/.*)?$/], async (req, res, next) => {
      try {
        const rawHtml = await fs.readFile(path.join(rootDir, 'admin-app.html'), 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        res
          .status(200)
          .set({
            'Content-Type': 'text/html',
            'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          })
          .end(transformed);
      } catch (err) {
        next(err);
      }
    });

    app.get('/', async (req, res, next) => {
      try {
        const rawHtml = await fs.readFile(path.join(rootDir, 'index.html'), 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        res
          .status(200)
          .set({
            'Content-Type': 'text/html',
            'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          })
          .end(transformed);
      } catch (err) {
        next(err);
      }
    });
  } else {
    app.use(express.static(distPublicDir, { index: false }));

    app.get(['/AdminLogin', /^\/admin(\/.*)?$/], (_req, res) => {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
      res.sendFile(path.join(distPublicDir, 'admin-app.html'));
    });

    app.get('/{*splat}', (_req, res) => {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
      res.sendFile(path.join(distPublicDir, 'index.html'));
    });
  }

  server.listen(config.port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${config.port} (${config.nodeEnv})`);
  });
}

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
