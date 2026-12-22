import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { config } from '../server/config.js';
import {
  decryptSecret,
  encryptSecret,
  encryptSecretVersioned,
  getMfaEncryptionMetadata,
} from '../server/mfaCrypto.js';
import { toPublicResumeConfig, toPublicWebsiteConfig } from '../server/routes/public.js';
import { validateUploadedImage } from '../server/imageValidation.js';
import { checkDistributedRateLimit } from '../server/security.js';

function makeMinimalValidPng(width = 1, height = 1): Buffer {
  // Valid 1x1 transparent PNG (standard minimal signature + IHDR + IDAT + IEND)
  if (width === 1 && height === 1) {
    return Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );
  }
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // RGBA
  const ihdrChunk = Buffer.concat([Buffer.from([0, 0, 0, 13]), Buffer.from('IHDR'), ihdrData, Buffer.alloc(4)]);
  const iendChunk = Buffer.concat([Buffer.alloc(4), Buffer.from('IEND'), Buffer.alloc(4)]);
  return Buffer.concat([sig, ihdrChunk, iendChunk]);
}

function makeMinimalValidGif(width = 1, height = 1): Buffer {
  const buf = Buffer.alloc(14);
  buf.write('GIF89a', 0, 'ascii');
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  buf[13] = 0x3b; // trailer
  return buf;
}

function makeMinimalValidJpeg(width = 16, height = 16): Buffer {
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, (height >> 8) & 0xff, height & 0xff, (width >> 8) & 0xff, width & 0xff, 0x01, 0x01, 0x11, 0x00]);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02]), sof, Buffer.from([0xff, 0xd9])]);
}

function makeMinimalValidWebp(width = 4, height = 4): Buffer {
  const vp8x = Buffer.alloc(18);
  vp8x.write('VP8X', 0, 'ascii');
  vp8x.writeUInt32LE(10, 4);
  const w = width - 1;
  const h = height - 1;
  vp8x[12] = w & 0xff;
  vp8x[13] = (w >> 8) & 0xff;
  vp8x[14] = (w >> 16) & 0xff;
  vp8x[15] = h & 0xff;
  vp8x[16] = (h >> 8) & 0xff;
  vp8x[17] = (h >> 16) & 0xff;
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(4 + vp8x.length, 4);
  header.write('WEBP', 8, 'ascii');
  return Buffer.concat([header, vp8x]);
}

test('SEC-01: Vite dev server uses explicit trusted host allowlist and never enables middleware in prod', () => {
  const viteCfg = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf-8');
  const serverTs = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf-8');
  assert.equal(/allowedHosts:\s*true/.test(viteCfg), false);
  assert.ok(viteCfg.includes('.run.app'));
  assert.ok(viteCfg.includes('.aistudio.google.com'));
  assert.ok(serverTs.includes('Boolean(process.env.VERCEL)'));
  assert.ok(serverTs.includes('allowedHosts'));
});

test('SEC-03: public.ts uses explicit column lists and DTO allowlists exclude admin settings', () => {
  const publicTs = fs.readFileSync(path.resolve(process.cwd(), 'server/routes/public.ts'), 'utf-8');
  assert.equal(/\.select\(\s*['"]\*['"]\s*\)/.test(publicTs), false, 'public.ts must not contain SELECT *');

  const siteDto = toPublicWebsiteConfig({
    id: 'secret-id',
    site_title: 'Portfolio',
    site_description: 'Desc',
    brand_prompt_text: '~/P $',
    hero_status_label: 'Running',
    contact_subtitle: 'Contact',
    footer_text: 'Footer',
    default_theme: 'light',
    admin_idle_timeout_minutes: 10,
    legacy_import_completed: true,
    future_private_flag: 'must-not-leak',
  });
  assert.deepEqual(Object.keys(siteDto!).sort(), [
    'brand_prompt_text',
    'contact_subtitle',
    'default_theme',
    'footer_text',
    'hero_status_label',
    'site_description',
    'site_title',
  ]);
  assert.equal('admin_idle_timeout_minutes' in siteDto!, false);
  assert.equal('legacy_import_completed' in siteDto!, false);
  assert.equal('future_private_flag' in siteDto!, false);

  const resumeDto = toPublicResumeConfig({
    id: 'secret-id',
    is_active: true,
    filename_prefix: 'Resume',
    include_sections: { summary: true, experience: true },
    header_note: 'Note',
    ats_footer: 'Footer',
    internal_column: 'hidden',
  });
  assert.deepEqual(Object.keys(resumeDto!).sort(), [
    'ats_footer',
    'filename_prefix',
    'header_note',
    'include_sections',
  ]);
});

test('SEC-04, SEC-06, SEC-09: security headers, CSRF origin/cookie checks, body limits, and minimal health endpoint', async () => {
  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Public liveness check leaks no env var names or integration diagnostics
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(healthRes.headers.get('permissions-policy'));
    assert.ok(healthRes.headers.get('x-request-id'));
    const cspRo = healthRes.headers.get('content-security-policy-report-only') || '';
    assert.ok(cspRo.includes('sha256-XDJ0cXTdkqm2YSK2kb4AKLW12SRQ4kHf93e3BozDWBk='));
    assert.ok(cspRo.includes('frame-ancestors'));
    assert.ok(cspRo.includes('aistudio.google.com'));
    assert.equal(healthRes.headers.get('access-control-allow-origin'), null);

    const healthBody = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthBody.ok, true);
    assert.equal('envValidation' in healthBody, false);
    assert.equal('integrations' in healthBody, false);

    // Admin health diagnostics requires authentication and sets no-store cache control
    const adminHealthRes = await fetch(`${baseUrl}/api/admin/health`);
    assert.equal(adminHealthRes.status, 401);
    assert.match(adminHealthRes.headers.get('cache-control') || '', /no-store/i);

    // Cross-origin POST blocked (403)
    const crossOriginRes = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example.com',
      },
      body: JSON.stringify({}),
    });
    assert.equal(crossOriginRes.status, 403);

    // Same-host wrong-port Origin blocked (403)
    const wrongPortRes = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: `http://127.0.0.1:${addr.port + 1}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(wrongPortRes.status, 403);

    // Malformed Origin blocked (403)
    const malformedOriginRes = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'not-a-valid-origin',
      },
      body: JSON.stringify({}),
    });
    assert.equal(malformedOriginRes.status, 403);

    // Cookie-authenticated admin POST missing Origin, Referer, and X-Requested-With blocked (403)
    const missingCsrfRes = await fetch(`${baseUrl}/api/admin/auth/ping`, {
      method: 'POST',
      headers: {
        Cookie: 'admin_session=synthetic-cookie-value-12345',
      },
    });
    assert.equal(missingCsrfRes.status, 403);

    // Cookie-authenticated admin POST WITH X-Requested-With passes CSRF (not 403) and reaches auth middleware (401 or 503 if DB unconfigured)
    const withCsrfRes = await fetch(`${baseUrl}/api/admin/auth/ping`, {
      method: 'POST',
      headers: {
        Cookie: 'admin_session=synthetic-cookie-value-12345',
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    assert.ok(withCsrfRes.status === 401 || withCsrfRes.status === 503, `Expected 401 or 503 after passing CSRF, got ${withCsrfRes.status}`);

    // Oversized non-upload JSON (> 512kb) rejected with 413
    const bigBodyRes = await fetch(`${baseUrl}/api/admin/auth/request-otp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ email: 'a@b.com', pad: 'x'.repeat(600 * 1024) }),
    });
    assert.equal(bigBodyRes.status, 413);
  } finally {
    server.close();
  }
});

test('SEC-05: distributed rate limit helper falls back safely and migration 011 defines atomic RPCs & least-privilege grants', async () => {
  const key = `unit-test-rl-${Date.now()}`;
  const r1 = await checkDistributedRateLimit(key, 2, 60_000);
  const r2 = await checkDistributedRateLimit(key, 2, 60_000);
  const r3 = await checkDistributedRateLimit(key, 2, 60_000);
  assert.equal(r1.allowed, true);
  assert.equal(r2.allowed, true);
  assert.equal(r3.allowed, false);
  assert.ok(r3.retryAfterSec >= 1);

  const sql = fs.readFileSync(path.resolve(process.cwd(), 'supabase/migrations/011_security_hardening.sql'), 'utf-8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.api_rate_limits/i);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.consume_rate_limit/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.consume_rate_limit.*TO service_role/i);
  assert.match(sql, /REVOKE SELECT ON TABLE public\.website_configs FROM anon, authenticated/i);
  assert.match(sql, /REVOKE SELECT ON TABLE public\.resume_configs FROM anon, authenticated/i);
});

test('SEC-07: MFA encryption preserves legacy secrets, supports versioned envelopes, and falls back across rotation keys', () => {
  const prevPrimary = config.mfaEncryptionKey;
  const prevPrevious = config.mfaEncryptionKeyPrevious;
  const prevService = config.supabaseServiceRoleKey;
  try {
    // 1. Encrypt under legacy service-role-derived key
    config.mfaEncryptionKey = '';
    config.mfaEncryptionKeyPrevious = '';
    config.supabaseServiceRoleKey = 'legacy-service-key-test';
    const legacyCipher = encryptSecret('JBSWY3DPEHPK3PXP');
    assert.equal(getMfaEncryptionMetadata().mode, 'service_role_derived');

    // 2. Introduce independent MFA_ENCRYPTION_KEY — legacy cipher must remain readable!
    const independentKey1 = crypto.randomBytes(32).toString('base64');
    config.mfaEncryptionKey = independentKey1;
    assert.equal(getMfaEncryptionMetadata().mode, 'independent');
    assert.equal(decryptSecret(legacyCipher), 'JBSWY3DPEHPK3PXP');

    const v1Cipher = encryptSecretVersioned('JBSWY3DPEHPK3PXP', 'k1');
    assert.ok(v1Cipher.startsWith('v1:k1:'));
    assert.equal(decryptSecret(v1Cipher), 'JBSWY3DPEHPK3PXP');

    // 3. Rotate to independentKey2 keeping independentKey1 in MFA_ENCRYPTION_KEY_PREVIOUS
    config.mfaEncryptionKeyPrevious = independentKey1;
    config.mfaEncryptionKey = crypto.randomBytes(32).toString('base64');
    assert.equal(decryptSecret(v1Cipher), 'JBSWY3DPEHPK3PXP');
    assert.equal(getMfaEncryptionMetadata().hasPreviousRotationKey, true);
    assert.equal('key' in getMfaEncryptionMetadata(), false);
  } finally {
    config.mfaEncryptionKey = prevPrimary;
    config.mfaEncryptionKeyPrevious = prevPrevious;
    config.supabaseServiceRoleKey = prevService;
  }
});

test('SEC-08: binary image validator accepts valid PNG/GIF/JPEG/WebP and rejects spoofing, SVG, corruption, and pixel bombs', () => {
  assert.equal(validateUploadedImage(makeMinimalValidPng().toString('base64'), 'image/png').ok, true);
  assert.equal(validateUploadedImage(makeMinimalValidGif(10, 10).toString('base64'), 'image/gif').ok, true);
  assert.equal(validateUploadedImage(makeMinimalValidJpeg(16, 16).toString('base64'), 'image/jpeg').ok, true);
  assert.equal(validateUploadedImage(makeMinimalValidWebp(4, 4).toString('base64'), 'image/webp').ok, true);

  // MIME mismatch rejected
  assert.equal(validateUploadedImage(makeMinimalValidPng().toString('base64'), 'image/jpeg').ok, false);

  // SVG smuggling rejected
  const svgB64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
  assert.equal(validateUploadedImage(svgB64, 'image/png').ok, false);

  // Corrupted / truncated bytes rejected
  assert.equal(validateUploadedImage(Buffer.from('not-an-image-at-all-123456').toString('base64'), 'image/png').ok, false);

  // Excessive dimensions (> 8192 px) rejected
  assert.equal(validateUploadedImage(makeMinimalValidPng(9000, 100).toString('base64'), 'image/png').ok, false);

  // Excessive pixel count (> 25 MP) rejected
  assert.equal(validateUploadedImage(makeMinimalValidPng(6000, 5000).toString('base64'), 'image/png').ok, false);
});
