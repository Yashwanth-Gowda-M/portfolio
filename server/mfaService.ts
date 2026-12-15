import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';
import crypto from 'node:crypto';
import { hashSecretValue } from './security.js';

export function normalizeBackupCode(code: string): string {
  return String(code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function generateTotpSecret(): string {
  const secret = new OTPAuth.Secret({ size: 20 });
  return secret.base32;
}

export function generateBackupCodes(count = 10): { backupCodes: string[]; backupHashes: string[] } {
  const backupCodes: string[] = [];
  const backupHashes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    backupCodes.push(formatted);
    backupHashes.push(hashSecretValue(normalizeBackupCode(formatted)));
  }
  return { backupCodes, backupHashes };
}

export async function generateQrCodeDataUrl(
  email: string,
  base32Secret: string,
  issuer = 'Portfolio Control Plane'
): Promise<{ qrCodeUrl: string; otpauthUrl: string; issuer: string }> {
  const cleanIssuer = issuer.trim() || 'Portfolio Control Plane';
  const totp = new OTPAuth.TOTP({
    issuer: cleanIssuer,
    label: email,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(base32Secret),
  });

  const otpauthUrl = totp.toString();
  const qrCodeUrl = await QRCode.toDataURL(otpauthUrl, { width: 220, margin: 1 });
  return { qrCodeUrl, otpauthUrl, issuer: cleanIssuer };
}

export function verifyTotpToken(
  base32Secret: string,
  token: string,
  lastUsedStep?: number | null
): { valid: boolean; step?: number } {
  const cleanToken = String(token || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanToken)) {
    return { valid: false };
  }

  const totp = new OTPAuth.TOTP({
    issuer: 'Portfolio Control Plane',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(base32Secret),
  });

  const delta = totp.validate({ token: cleanToken, window: 1 });
  if (delta === null) {
    return { valid: false };
  }

  const currentStep = Math.floor(Date.now() / 30000) + delta;
  if (lastUsedStep !== null && lastUsedStep !== undefined && currentStep <= lastUsedStep) {
    return { valid: false };
  }

  return { valid: true, step: currentStep };
}
