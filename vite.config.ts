import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

function getAllowedDevHosts(): string[] {
  const defaults = [
    'localhost',
    '127.0.0.1',
    '.run.app',
    '.aistudio.google.com',
    '.googleusercontent.com',
  ];
  const extra = (process.env.ALLOWED_DEV_HOSTS || '')
    .split(',')
    .map((h) => h.trim())
    .filter((h) => Boolean(h) && /^[a-z0-9.-]+$/i.test(h));
  return Array.from(new Set([...defaults, ...extra]));
}

export const allowedDevHosts = getAllowedDevHosts();

export default defineConfig({
  plugins: [react()],
  server: {
    host: process.env.DEV_SERVER_HOST || '0.0.0.0',
    port: 3000,
    allowedHosts: allowedDevHosts,
  },
  build: {
    outDir: 'dist/public',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: path.resolve(import.meta.dirname, 'index.html'),
        admin: path.resolve(import.meta.dirname, 'admin-app.html'),
      },
    },
  },
});
