import crypto from 'node:crypto';
import { config } from './config.js';

export function isMfaEncryptionReady(): boolean {
  const raw = config.mfaEncryptionKey;
  if (raw) {
    try {
      return Buffer.from(raw, 'base64').length === 32;
    } catch {
      return false;
    }
  }
  return Boolean(config.supabaseServiceRoleKey);
}

function getEncryptionKey(): Buffer {
  const raw = config.mfaEncryptionKey;
  if (raw) {
    let key: Buffer;
    try {
      key = Buffer.from(raw, 'base64');
    } catch {
      throw new Error('FATAL: MFA_ENCRYPTION_KEY must be a valid base64-encoded 32-byte key.');
    }
    if (key.length !== 32) {
      throw new Error(`FATAL: MFA_ENCRYPTION_KEY must decode to exactly 32 bytes (got ${key.length} bytes).`);
    }
    return key;
  }

  if (config.supabaseServiceRoleKey) {
    return crypto
      .createHmac('sha256', 'portfolio-mfa-aes256-v1')
      .update(config.supabaseServiceRoleKey)
      .digest();
  }

  throw new Error('FATAL: Server MFA encryption key is unavailable (no MFA_ENCRYPTION_KEY or SUPABASE_SERVICE_ROLE_KEY configured).');
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

export function decryptSecret(ciphertextBase64: string): string {
  const key = getEncryptionKey();
  const raw = Buffer.from(ciphertextBase64, 'base64');
  if (raw.length < 28) {
    throw new Error('Invalid encrypted secret length.');
  }
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const encrypted = raw.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}
