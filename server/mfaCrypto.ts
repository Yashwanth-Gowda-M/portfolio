import crypto from 'node:crypto';
import { config } from './config.js';

const VERSIONED_PREFIX = 'v1:';

function parseBase64Key(raw: string, label: string): Buffer {
  let key: Buffer;
  try {
    key = Buffer.from(raw, 'base64');
  } catch {
    throw new Error(`FATAL: ${label} must be a valid base64-encoded 32-byte key.`);
  }
  if (key.length !== 32) {
    throw new Error(`FATAL: ${label} must decode to exactly 32 bytes (got ${key.length} bytes).`);
  }
  return key;
}

function deriveLegacyServiceRoleKey(): Buffer | null {
  if (!config.supabaseServiceRoleKey) return null;
  return crypto
    .createHmac('sha256', 'portfolio-mfa-aes256-v1')
    .update(config.supabaseServiceRoleKey)
    .digest();
}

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

export function getMfaEncryptionMetadata(): {
  ready: boolean;
  mode: 'independent' | 'service_role_derived' | 'unavailable';
  hasPreviousRotationKey: boolean;
} {
  const hasIndependent = Boolean(config.mfaEncryptionKey);
  const hasPrevious = Boolean(config.mfaEncryptionKeyPrevious);
  if (hasIndependent) {
    return {
      ready: isMfaEncryptionReady(),
      mode: 'independent',
      hasPreviousRotationKey: hasPrevious,
    };
  }
  if (config.supabaseServiceRoleKey) {
    return {
      ready: true,
      mode: 'service_role_derived',
      hasPreviousRotationKey: hasPrevious,
    };
  }
  return {
    ready: false,
    mode: 'unavailable',
    hasPreviousRotationKey: hasPrevious,
  };
}

function getEncryptionKey(): Buffer {
  const raw = config.mfaEncryptionKey;
  if (raw) {
    return parseBase64Key(raw, 'MFA_ENCRYPTION_KEY');
  }

  const legacyKey = deriveLegacyServiceRoleKey();
  if (legacyKey) return legacyKey;

  throw new Error('FATAL: Server MFA encryption key is unavailable (no MFA_ENCRYPTION_KEY or SUPABASE_SERVICE_ROLE_KEY configured).');
}

function getDecryptionCandidateKeys(): Buffer[] {
  const candidates: Buffer[] = [getEncryptionKey()];

  if (config.mfaEncryptionKeyPrevious) {
    try {
      candidates.push(parseBase64Key(config.mfaEncryptionKeyPrevious, 'MFA_ENCRYPTION_KEY_PREVIOUS'));
    } catch {
      // Skip malformed optional rotation key so primary key remains usable
    }
  }

  // Backward-compatibility transition: if an independent MFA_ENCRYPTION_KEY is introduced later,
  // allow decrypting previously enrolled records that were encrypted with the legacy derived key.
  if (config.mfaEncryptionKey) {
    const legacy = deriveLegacyServiceRoleKey();
    if (legacy) candidates.push(legacy);
  }

  return candidates;
}

function decryptPayloadWithKey(key: Buffer, raw: Buffer): string {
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

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

export function encryptSecretVersioned(plaintext: string, keyId = 'primary'): string {
  const cleanId = keyId.replace(/[^a-zA-Z0-9_-]/g, '') || 'primary';
  return `${VERSIONED_PREFIX}${cleanId}:${encryptSecret(plaintext)}`;
}

export function decryptSecret(ciphertextValue: string): string {
  let encoded = String(ciphertextValue || '').trim();
  if (encoded.startsWith(VERSIONED_PREFIX)) {
    const secondColon = encoded.indexOf(':', VERSIONED_PREFIX.length);
    if (secondColon === -1) {
      throw new Error('Invalid versioned encrypted secret format.');
    }
    encoded = encoded.slice(secondColon + 1);
  }

  const raw = Buffer.from(encoded, 'base64');
  if (raw.length < 28) {
    throw new Error('Invalid encrypted secret length.');
  }

  const candidates = getDecryptionCandidateKeys();
  let lastError: unknown;
  for (const key of candidates) {
    try {
      return decryptPayloadWithKey(key, raw);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Unable to decrypt secret.');
}
