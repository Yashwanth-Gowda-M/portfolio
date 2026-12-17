import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.js';
import { isAdminSessionIdleExpired } from '../server/security.js';
import { EmailTemplates } from '../server/email.js';
import { createApp } from '../server/app.js';

test('adminAuth sends 6-digit OTP via Resend OTP_FROM_EMAIL and never uses Supabase signInWithOtp magic links', () => {
  const adminAuthSource = fs.readFileSync(
    path.resolve(process.cwd(), 'server/routes/adminAuth.ts'),
    'utf-8',
  );

  assert.equal(adminAuthSource.includes('signInWithOtp'), false, 'Must not send Supabase Auth magic links');
  assert.equal(adminAuthSource.includes('auth.verifyOtp'), false, 'Must not depend on Supabase Auth OTP verification');
  assert.ok(adminAuthSource.includes('sendResendEmail'), 'Admin OTP must be delivered via Resend');
  assert.ok(adminAuthSource.includes("purpose: 'ADMIN_LOGIN'"), 'Admin OTP must be stored in otp_verifications');
  assert.ok(adminAuthSource.includes('EmailTemplates.adminLoginOtp'), 'Admin OTP must use 6-digit OTP email template');
});

test('adminLoginOtp template renders 6-digit numeric OTP without Supabase sign-in link', () => {
  const tpl = EmailTemplates.adminLoginOtp({ otp: '482910', expiryMinutes: 5 });
  assert.equal(tpl.subject, 'Admin Portal – Login Verification');
  assert.ok(tpl.html.includes('482910'), 'Email HTML must display the 6-digit OTP');
  assert.equal(/supabase|your sign-in link/i.test(tpl.html), false, 'Email must not reference Supabase sign-in links');
});

test('admin session idle timeout expires after 10 minutes of inactivity and fails closed', async () => {
  assert.equal(config.adminSessionIdleTimeoutSeconds, 600);
  const baseMs = Date.UTC(2026, 11, 17, 12, 0, 0);

  assert.equal(
    isAdminSessionIdleExpired(new Date(baseMs).toISOString(), null, baseMs + 9 * 60 * 1000 + 59 * 1000),
    false
  );
  assert.equal(
    isAdminSessionIdleExpired(new Date(baseMs).toISOString(), null, baseMs + 10 * 60 * 1000),
    true
  );
  assert.equal(
    isAdminSessionIdleExpired(null, new Date(baseMs).toISOString(), baseMs + 11 * 60 * 1000),
    true
  );
  assert.equal(isAdminSessionIdleExpired(null, null, baseMs), true);
  assert.equal(isAdminSessionIdleExpired('not-a-date', null, baseMs), true);

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/admin/auth/ping`, { method: 'POST' });
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('AI assistant, visitor chat, and Gemini integrations are completely removed', async () => {
  const appSource = fs.readFileSync(path.resolve(process.cwd(), 'server/app.ts'), 'utf-8');
  const configSource = fs.readFileSync(path.resolve(process.cwd(), 'server/config.ts'), 'utf-8');
  const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
  const pkgJson = fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf-8');

  assert.equal(appSource.includes('visitorChat'), false);
  assert.equal(configSource.includes('GEMINI_API_KEY'), false);
  assert.equal(indexHtml.includes('openChat'), false);
  assert.equal(indexHtml.includes('id="fab"'), false);
  assert.equal(indexHtml.includes('id="cw"'), false);
  assert.equal(pkgJson.includes('@google/genai'), false);

  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/visitor/session`);
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});
