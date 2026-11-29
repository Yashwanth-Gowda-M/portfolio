import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EmailTemplates } from '../server/email.js';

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

test('visitor OTP uses separate USER_VERIFY_EMAIL sender via sendVisitorOtpEmail instead of OTP_FROM_EMAIL', () => {
  const visitorSource = fs.readFileSync(
    path.resolve(process.cwd(), 'server/routes/visitorChat.ts'),
    'utf-8',
  );
  const emailSource = fs.readFileSync(
    path.resolve(process.cwd(), 'server/email.ts'),
    'utf-8',
  );

  assert.ok(visitorSource.includes('sendVisitorOtpEmail('), 'Visitor OTP must use sendVisitorOtpEmail');
  assert.ok(emailSource.includes('from: config.userVerifyEmail'), 'sendVisitorOtpEmail must send from USER_VERIFY_EMAIL');
});
