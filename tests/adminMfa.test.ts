import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as OTPAuth from 'otpauth';
import { config } from '../server/config.js';
import { decryptSecret, encryptSecret, isMfaEncryptionReady } from '../server/mfaCrypto.js';
import {
  generateBackupCodes,
  generateQrCodeDataUrl,
  generateTotpSecret,
  normalizeBackupCode,
  verifyTotpToken,
} from '../server/mfaService.js';
import { hashSecretValue } from '../server/security.js';

test('MFA secret encryption derives key automatically from SUPABASE_SERVICE_ROLE_KEY or optional MFA_ENCRYPTION_KEY and fails closed when absent', () => {
  const prevKey = config.mfaEncryptionKey;
  const prevServiceKey = config.supabaseServiceRoleKey;
  try {
    config.mfaEncryptionKey = '';
    config.supabaseServiceRoleKey = '';
    assert.equal(isMfaEncryptionReady(), false);
    assert.throws(() => encryptSecret('JBSWY3DPEHPK3PXP'), /unavailable/);

    config.mfaEncryptionKey = Buffer.from('too-short').toString('base64');
    assert.equal(isMfaEncryptionReady(), false);
    assert.throws(() => encryptSecret('JBSWY3DPEHPK3PXP'), /32 bytes/);

    config.mfaEncryptionKey = '';
    config.supabaseServiceRoleKey = 'test-service-role-secret-for-mfa';
    assert.equal(isMfaEncryptionReady(), true);
    const autoSecret = generateTotpSecret();
    const autoCipher = encryptSecret(autoSecret);
    assert.equal(decryptSecret(autoCipher), autoSecret);

    config.mfaEncryptionKey = crypto.randomBytes(32).toString('base64');
    assert.equal(isMfaEncryptionReady(), true);
    const cipher1 = encryptSecret(autoSecret);
    const cipher2 = encryptSecret(autoSecret);
    assert.notEqual(cipher1, cipher2);
    assert.equal(decryptSecret(cipher1), autoSecret);
    assert.equal(decryptSecret(cipher2), autoSecret);

    const tampered = Buffer.from(cipher1, 'base64');
    tampered[tampered.length - 1] ^= 0xff;
    assert.throws(() => decryptSecret(tampered.toString('base64')));
  } finally {
    config.mfaEncryptionKey = prevKey;
    config.supabaseServiceRoleKey = prevServiceKey;
  }
});

test('TOTP secret, QR code data URL, 10 backup codes, normalization, and replay protection work correctly', async () => {
  const secret = generateTotpSecret();
  assert.ok(secret.length >= 16);

  const qr = await generateQrCodeDataUrl('admin@example.com', secret, 'My Portfolio Admin');
  assert.ok(qr.qrCodeUrl.startsWith('data:image/png;base64,'));
  assert.equal(qr.issuer, 'My Portfolio Admin');

  const { backupCodes, backupHashes } = generateBackupCodes(10);
  assert.equal(backupCodes.length, 10);
  assert.equal(backupHashes.length, 10);
  assert.equal(new Set(backupCodes).size, 10);
  assert.match(backupCodes[0], /^[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.equal(backupHashes[0], hashSecretValue(normalizeBackupCode(backupCodes[0].toLowerCase())));

  const totp = new OTPAuth.TOTP({
    issuer: 'Portfolio Control Plane',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secret),
  });
  const validCode = totp.generate();

  const first = verifyTotpToken(secret, validCode, null);
  assert.equal(first.valid, true);
  assert.equal(typeof first.step, 'number');

  const replay = verifyTotpToken(secret, validCode, first.step);
  assert.equal(replay.valid, false);

  if (validCode !== '000000') {
    assert.equal(verifyTotpToken(secret, '000000', null).valid, false);
  }
});

test('Migration 005 defines idempotent admin MFA columns and verification purposes', () => {
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/005_admin_mfa.sql'),
    'utf-8'
  );
  assert.match(sql, /ADD COLUMN IF NOT EXISTS mfa_enabled/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS mfa_secret_enc/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS mfa_backup_codes_hash/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS mfa_last_used_step/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS mfa_enrolled_at/i);
  assert.match(sql, /ADMIN_MFA_CHALLENGE/);
  assert.match(sql, /ADMIN_MFA_ENROLL/);
});
