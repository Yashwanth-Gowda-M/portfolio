# DevSecOps Security Remediation Report

**Application:** Yashwanth Gowda M — Portfolio & Admin Control Plane  
**Date:** 2026-12-22  
**Baseline:** Restored snapshot (`2026-12-22T09:26:40.244706Z`)  
**Scope:** Non-destructive, backward-compatible security hardening (`SEC-01` through `SEC-10`)

---

## A. EXECUTIVE SUMMARY

| Metric | Count |
| --- | --- |
| Total findings reviewed | 10 (`SEC-01` to `SEC-10`) |
| Fixed | 7 (`SEC-01`, `SEC-03`, `SEC-04`, `SEC-06`, `SEC-07`, `SEC-08`, `SEC-09`) |
| Partially fixed | 1 (`SEC-05` — code and SQL migration complete; live cross-instance enforcement requires running migration `011_security_hardening.sql` in Supabase) |
| Deferred / Read-only | 2 (`SEC-02` — lockfile regeneration deferred to avoid destructive deletion; `SEC-10` — read-only hygiene review per instructions) |
| Remaining risks | `package-lock.json` sync/integrity drift (for npm-based CI/Vercel installs), Supabase migration `011` not yet applied to live DB, CSP currently in `Report-Only` mode, optional `MFA_ENCRYPTION_KEY` not yet provisioned |

**Overall security posture:** Significantly strengthened with zero breaking changes to existing UI/UX, API contracts, MFA enrollments, database records, Google AI Studio preview, or Vercel compatibility.

**Production readiness recommendation:** **Conditionally ready.** Apply `supabase/migrations/011_security_hardening.sql` in Supabase, regenerate `package-lock.json` cleanly via npm in a controlled environment if Vercel uses `npm install`/`npm ci`, verify live OTP/MFA/CMS/contact/upload flows in production, and promote CSP from `Report-Only` to enforced after reviewing browser reports.

---

## B. SECURITY REMEDIATION SUMMARY

| Finding ID | Severity | Previous Issue | Fix Implemented | Affected Files | Status | Functional Impact |
| --- | --- | --- | --- | --- | --- | --- |
| `SEC-01` | HIGH | Vite dev server set `allowedHosts: true` and only checked `NODE_ENV === 'production'` to disable Vite middleware | Replaced unrestricted `allowedHosts` with explicit local + Google AI Studio preview allowlist (`.run.app`, `.aistudio.google.com`, `.googleusercontent.com`, `localhost`, `127.0.0.1`, plus optional `ALLOWED_DEV_HOSTS`). Kept `0.0.0.0` default binding (overridable via `DEV_SERVER_HOST`). Gated Vite middleware strictly behind `NODE_ENV !== 'production' && !process.env.VERCEL`. | `vite.config.ts`, `server.ts`, `.env.example` | FIXED | None — AI Studio preview & local dev preserved; production never mounts Vite middleware |
| `SEC-02` | HIGH | `package-lock.json` missing `@types/qrcode`, `otpauth`, `qrcode`, retains removed `@google/genai`, `@types/ws`, `ws`, and has 165 entries missing `integrity` hashes; Edge Function uses floating `@supabase/supabase-js@2` | Audited `package.json`, `package-lock.json`, `bun.lock`, and ran read-only `bun audit` (0 vulnerabilities across 227 packages) and `npm ls --depth=0`. Preserved lockfiles intact without deleting/fabricating hashes or running `npm audit fix --force`. Documented safe regeneration steps below. | Read-only audit (`package.json`, `package-lock.json`, `bun.lock`, `supabase/functions/process-escalations/index.ts`) | DEFERRED | None — no dependencies modified or removed |
| `SEC-03` | HIGH | `GET /api/portfolio` executed `SELECT *` on 18 tables and returned full `website_configs` and `resume_configs` rows (exposing `admin_idle_timeout_minutes`, `legacy_import_completed`, internal IDs/timestamps) | Replaced all `SELECT *` queries in `GET /api/portfolio` with explicit column selections. Added strict DTO allowlist mappers `toPublicWebsiteConfig` and `toPublicResumeConfig` so administrative or future private columns never leak publicly. Added column-level `REVOKE/GRANT SELECT` in migration `011` to harden direct PostgREST `anon`/`authenticated` reads. Preserved `/admin` and `/AdminLogin` public login entry points. | `server/routes/public.ts`, `supabase/migrations/011_security_hardening.sql` | FIXED | None — public frontend receives every field it consumes; admin settings remain available on authenticated `/api/admin/settings` |
| `SEC-04` | MEDIUM | `verifyCsrfOrigin` compared hostnames without scheme/port and unconditionally passed requests missing `Origin` even on cookie-authenticated admin mutations; raw `X-Forwarded-For` was parsed directly | Hardened `verifyCsrfOrigin` to validate complete origins (`protocol + hostname + port`), reject malformed `Origin`/`Referer`, check `Referer` origin when `Origin` is absent, require `Origin`/`Referer` or `X-Requested-With: XMLHttpRequest` (already sent by `src/admin/api.ts`) on cookie-authenticated admin mutations, keep zero wildcard CORS `*` with `Vary: Origin`, and switch `getClientMeta` to Express trusted `req.ip` (`trust proxy = 1`). Preserved `HttpOnly`, `Secure`, `SameSite=None; Partitioned` on HTTPS and `SameSite=Lax` on local HTTP. | `server/security.ts` | FIXED | None — AI Studio embedded iframe auth, OTP, MFA, logout, and CMS requests continue working |
| `SEC-05` | MEDIUM | In-memory `rateBuckets` reset per serverless instance and cold start | Created `public.api_rate_limits` table and atomic `SECURITY DEFINER` RPCs (`consume_rate_limit`, `cleanup_expired_rate_limits`) in migration `011` with RLS enabled and `service_role`-only execution. Added `checkDistributedRateLimit` with fast L1 local check and graceful fallback if migration `011` is not yet applied. Applied to contact form, OTP requests/verifications, unauthorized alert throttling, and MFA/backup verification. Added standard `Retry-After` HTTP headers on `429` responses. | `server/security.ts`, `server/routes/contact.ts`, `server/routes/adminAuth.ts`, `supabase/migrations/011_security_hardening.sql` | PARTIALLY FIXED | None — code falls back safely until SQL migration `011` is applied in Supabase |
| `SEC-06` | MEDIUM | CSP was disabled in Helmet and `vercel.json` had no security headers or admin `no-store` cache rules | Enabled Helmet `xContentTypeOptions`, `referrerPolicy`, production-only `HSTS`, `crossOriginResourcePolicy`, `Permissions-Policy`, and `Content-Security-Policy-Report-Only` with the exact SHA-256 hash of the theme-init inline script (`'sha256-XDJ0cXTdkqm2YSK2kb4AKLW12SRQ4kHf93e3BozDWBk='`) — zero `unsafe-inline`/`unsafe-eval` in `script-src` — and trusted `frame-ancestors` for Google AI Studio. Added matching headers and admin `no-store` caching in both Express and `vercel.json`. Scoped `8mb` JSON parsing strictly to `/api/admin/cms/upload-image` (`512kb` default, `10kb` contact). | `server/app.ts`, `vercel.json` | FIXED | None — Report-Only CSP prevents accidental breakage while surfacing violations for review |
| `SEC-07` | MEDIUM | MFA secret encryption lacked versioned envelope support and clean rotation fallback when decoupling from `SUPABASE_SERVICE_ROLE_KEY` | Preserved existing AES-256-GCM implementation and raw base64 format. Added `encryptSecretVersioned` (`v1:<keyId>:<base64>`), dual-format `decryptSecret` supporting primary `MFA_ENCRYPTION_KEY`, optional `MFA_ENCRYPTION_KEY_PREVIOUS`, and automatic legacy service-role fallback during controlled migration. Added non-secret `getMfaEncryptionMetadata()`. Updated `.env.example` with commented optional placeholders. Existing records untouched; no re-enrollment required. | `server/mfaCrypto.ts`, `server/config.ts`, `.env.example` | FIXED | None — 100% compatible with existing encrypted MFA secrets and backup codes |
| `SEC-08` | MEDIUM | `/api/admin/cms/upload-image` trusted client-declared MIME type and raw base64 decoding without magic-byte or dimension/pixel validation | Added zero-dependency binary validator `server/imageValidation.ts` validating strict base64 format, magic bytes matching declared MIME type (PNG/JPEG/WebP/GIF), structural integrity (headers + trailers), SVG/HTML smuggling rejection, max `8192×8192` px, max `25 MP`, and `5 MB` cap while preserving original bytes, quality, transparency, and GIF animations. | `server/imageValidation.ts`, `server/routes/adminCms.ts` | FIXED | None — valid PNG, JPEG, WebP, and animated GIF uploads preserve exact quality and storage paths |
| `SEC-09` | LOW | Public `/api/health` leaked `envValidation` (missing env var names) and `integrations`; `/api/portfolio` and `/api/admin/auth/request-otp` returned raw DB/Resend/env error details | Simplified public `GET /api/health` to `{ ok, status, timestamp }`; removed `integrations` from `GET /api/public-config`; added authenticated `GET /api/admin/health` diagnostics endpoint; added `X-Request-Id` correlation IDs; sanitized public/storage/Resend/startup error responses and logged details server-side. | `server/app.ts`, `server.ts`, `server/routes/public.ts`, `server/routes/adminAuth.ts`, `server/routes/adminCms.ts`, `server/routes/adminOps.ts` | FIXED | None — no frontend page called public `/api/health` or `/api/public-config`; `OverviewPage` still uses authenticated `/api/admin/overview` |
| `SEC-10` | LOW | Hygiene review of `.gitignore`, `.aistudio`, and deployment artifacts | Read-only audit completed; no files deleted or modified. Recommendations documented in Section I below. | Read-only (`.gitignore`) | DEFERRED (READ-ONLY) | None |

---

## C. FILE-BY-FILE CHANGE SUMMARY

| File Path | Created or Modified | Previous Behavior | New Behavior | Reason for Change |
| --- | --- | --- | --- | --- |
| `vite.config.ts` | Modified | `allowedHosts: true`, hardcoded `host: '0.0.0.0'` | Explicit allowlist of local + AI Studio preview hosts (+ `ALLOWED_DEV_HOSTS`), optional `DEV_SERVER_HOST` override defaulting to `0.0.0.0` | `SEC-01` |
| `server.ts` | Modified | Checked only `NODE_ENV === 'production'`; logged raw fatal error object | Checks `NODE_ENV === 'production' \|\| Boolean(process.env.VERCEL)`; passes explicit `allowedHosts` to `createViteServer`; sanitizes fatal startup log | `SEC-01`, `SEC-09` |
| `vercel.json` | Modified | No `headers` block | Adds `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `HSTS`, `Content-Security-Policy-Report-Only`, and `Cache-Control: no-store` on admin/admin API routes | `SEC-06` |
| `.env.example` | Modified | Required vars only | Appends commented optional placeholders for `MFA_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY_PREVIOUS`, `ALLOWED_DEV_HOSTS`, and `DEV_SERVER_HOST` | `SEC-07`, `SEC-01` |
| `server/config.ts` | Modified | No rotation fallback key field | Adds optional `mfaEncryptionKeyPrevious` | `SEC-07` |
| `server/app.ts` | Modified | CSP disabled, global `8mb` JSON parser, no `X-Request-Id`, no `Permissions-Policy`, no admin `no-store` header | Adds `X-Request-Id`, `x-powered-by` disabled, Helmet headers + Report-Only CSP with exact script SHA-256 hash, `Permissions-Policy`, admin `no-store`, endpoint-scoped body limits (`10kb`/`512kb`/`8mb`), sanitized error handler | `SEC-06`, `SEC-08`, `SEC-09` |
| `server/security.ts` | Modified | Hostname-only CSRF check, unconditional pass without `Origin` on cookie auth, raw `X-Forwarded-For` parsing, in-memory-only rate limiter | Complete-origin CSRF + `Referer` check, rejects cookie-auth admin mutations missing Origin/Referer/`X-Requested-With`, uses `req.ip`, adds `checkDistributedRateLimit` with safe fallback | `SEC-04`, `SEC-05` |
| `server/routes/public.ts` | Modified | `SELECT *` on all 18 tables; returned full config rows; leaked DB/env errors in `/health` and `/portfolio` | Explicit column lists + DTO allowlists excluding admin settings; minimal public `/health` and `/public-config`; sanitized errors with correlation ID | `SEC-03`, `SEC-09` |
| `server/routes/contact.ts` | Modified | In-memory-only rate check without `Retry-After` | Uses `checkDistributedRateLimit` + `Retry-After` headers on `429` responses | `SEC-05` |
| `server/routes/adminAuth.ts` | Modified | In-memory rate limits; error responses included env var names and Resend sender/error details | Uses `checkDistributedRateLimit` + per-email verify limit + `Retry-After` headers; sanitizes auth/Resend error responses while keeping full server logs | `SEC-05`, `SEC-09` |
| `server/routes/adminCms.ts` | Modified | Base64 decode trusted declared MIME type; returned raw storage error | Validates binary signature/structure/dimensions/pixel limit via `validateUploadedImage`; logs raw storage errors server-side and returns clean message | `SEC-08`, `SEC-09` |
| `server/routes/adminOps.ts` | Modified | No authenticated `/api/admin/health` endpoint; enroll error referenced env var name | Adds authenticated `GET /api/admin/health`, exposes non-secret `encryptionMode` in `/settings`, sanitizes enroll/start error | `SEC-07`, `SEC-09` |
| `server/mfaCrypto.ts` | Modified | Single key derivation without envelope/rotation support | Preserves legacy AES-256-GCM format; adds versioned envelope decryption, `MFA_ENCRYPTION_KEY_PREVIOUS` & legacy service-role fallback, and `getMfaEncryptionMetadata()` | `SEC-07` |
| `server/imageValidation.ts` | Created | — | Zero-dependency binary image signature, structure, SVG-smuggling, and dimension/pixel validator (PNG, JPEG, WebP, GIF) | `SEC-08` |
| `supabase/migrations/011_security_hardening.sql` | Created | — | Idempotent additive migration creating `api_rate_limits`, atomic rate-limit RPCs, column-level `SELECT` grants on `website_configs`/`resume_configs`, and defense-in-depth `REVOKE ALL` on sensitive tables | `SEC-03`, `SEC-05` |
| `tests/securityHardening.test.ts` | Created | — | Automated security regression suite covering `SEC-01` through `SEC-09` using synthetic data | Regression verification |
| `DEVSECOPS_REMEDIATION_REPORT.md` | Created | — | This audit and remediation report | Reporting |

---

## D. DATABASE CHANGES

- **New migration file:** `supabase/migrations/011_security_hardening.sql` (sequential after `010_admin_session_idle_timeout.sql`; existing migrations `001`–`010` untouched).
- **New table:** `public.api_rate_limits` (`bucket_key TEXT PK`, `request_count INTEGER`, `window_started_at TIMESTAMPTZ`, `expires_at TIMESTAMPTZ`, `updated_at TIMESTAMPTZ`), indexed on `expires_at`.
- **New columns on existing tables:** None.
- **New database functions:**
  - `public.consume_rate_limit(p_bucket_key TEXT, p_max_requests INTEGER, p_window_seconds INTEGER)` (`SECURITY DEFINER`, `SET search_path = public`, atomic `INSERT ... ON CONFLICT DO UPDATE`, ~2% opportunistic cleanup).
  - `public.cleanup_expired_rate_limits()` (`SECURITY DEFINER`, `SET search_path = public`).
- **RLS & permission changes:**
  - Enabled RLS on `public.api_rate_limits` with no public policies; revoked all from `PUBLIC, anon, authenticated`; granted all to `service_role`.
  - Restricted RPC execution strictly to `service_role`.
  - Column-level `REVOKE/GRANT SELECT` on `public.website_configs` (allows only `site_title, site_description, brand_prompt_text, hero_status_label, contact_subtitle, footer_text, default_theme`).
  - Column-level `REVOKE/GRANT SELECT` on `public.resume_configs` (allows only `filename_prefix, include_sections, header_note, ats_footer`).
  - Defense-in-depth `REVOKE ALL` from `PUBLIC, anon, authenticated` on `admin_configs`, `admin_sessions`, `otp_verifications`, `security_events`, `notification_logs`, `contact_messages`.
- **Existing data impact:** Zero existing rows modified, deleted, or invalidated.
- **Migration execution instructions:** Open Supabase Dashboard → **SQL Editor** → paste contents of `supabase/migrations/011_security_hardening.sql` → run once. Safe to re-run (idempotent).
- **Rollback instructions:**
  ```sql
  DROP FUNCTION IF EXISTS public.consume_rate_limit(TEXT, INTEGER, INTEGER);
  DROP FUNCTION IF EXISTS public.cleanup_expired_rate_limits();
  DROP TABLE IF EXISTS public.api_rate_limits;
  GRANT SELECT ON public.website_configs TO anon, authenticated;
  GRANT SELECT ON public.resume_configs TO anon, authenticated;
  ```

---

## E. ENVIRONMENT VARIABLE CHANGES

| Variable | Existing or New | Required or Optional | Purpose | Manual Action Required |
| --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_URL` | Existing | Required | Supabase project URL | None |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `SUPABASE_ANON_KEY` | Existing | Required | Supabase public anon key | None |
| `SUPABASE_SERVICE_ROLE_KEY` | Existing | Required | Server-side Supabase admin access & legacy MFA key fallback | None |
| `ADMIN_EMAIL` | Existing | Required | Authorized administrator email | None |
| `RESEND_API_KEY` | Existing | Required | Resend API key | None |
| `OTP_FROM_EMAIL` | Existing | Required | Sender address for Admin OTP emails | None |
| `SECURITY_FROM_EMAIL` | Existing | Required | Sender address for security alerts | None |
| `MFA_ENCRYPTION_KEY` | Existing optional (now documented) | Optional | Independent base64 32-byte AES-256-GCM key decoupled from service-role key | Recommended for future rotation; not mandatory today |
| `MFA_ENCRYPTION_KEY_PREVIOUS` | New | Optional | Previous base64 32-byte key used strictly for decrypt fallback during rotation | None unless rotating an independent `MFA_ENCRYPTION_KEY` |
| `ALLOWED_DEV_HOSTS` | New | Optional | Comma-separated extra hostnames allowed by Vite dev server | None (defaults cover localhost & AI Studio) |
| `DEV_SERVER_HOST` | New | Optional | Overrides dev server bind address (default `0.0.0.0`) | None (set `127.0.0.1` only if running locally off-cloud) |

**Are existing environment variables sufficient?** **YES.** No new environment variable is mandatory for the application to boot, authenticate, or serve traffic.

---

## F. DEPENDENCY CHANGES

No packages were added, upgraded, or removed in `package.json`, `package-lock.json`, or `bun.lock`.

**Read-only dependency audit findings:**
- `bun.lock`: 100% in sync with `package.json` (all 21 direct dependencies present, including `otpauth@9.6.0`, `qrcode@1.5.4`, `@types/qrcode@1.5.6` with `sha512` integrity hashes).
- `bun audit`: **0 vulnerabilities found** (checked 227 packages, 169ms).
- `npm ls --depth=0`: All 21 direct dependencies resolve cleanly in `node_modules`.
- `package-lock.json` drift identified (not modified to respect workspace lockfile preservation rules):
  - Missing from root dependencies: `@types/qrcode`, `otpauth`, `qrcode`.
  - Obsolete entries retained: `@google/genai`, `@types/ws`, `ws`.
  - 165 entries missing `integrity` hashes.
- `supabase/functions/process-escalations/index.ts`: Uses `https://esm.sh/@supabase/supabase-js@2` (floating major version; left untouched because Deno is not installed in this container for runtime verification). Recommended pin: `https://esm.sh/@supabase/supabase-js@2.119.2` after testing in Supabase CLI/staging.

---

## G. FUNCTIONAL REGRESSION REPORT

| Feature | Expected Behavior | Actual Result | Status |
| --- | --- | --- | --- |
| TypeScript compilation (`tsc --noEmit`) | Zero type errors | Completed cleanly with exit code 0 | PASS |
| Production build (`compile_applet` / Vite) | Bundles both public and admin apps cleanly | `Build succeeded - the applet is compiled` | PASS |
| Automated unit & security tests (`npm run test`) | All existing + new tests pass | 16/16 passed (`0` failures) | PASS |
| Contact form validation, honeypot, 10kb limit, rate limiting | Rejects bad/dummy/oversized inputs, accepts honeypot silently, returns 429 on 4th hit | Verified by `tests/contactForm.test.ts` | PASS |
| Admin OTP template & no-Supabase-magic-link policy | Renders 6-digit OTP via Resend without magic links | Verified by `tests/adminAuth.test.ts` | PASS |
| Admin session idle timeout logic | Expires after 10 min inactivity, fails closed | Verified by `tests/adminAuth.test.ts` | PASS |
| MFA crypto, TOTP generation, QR data URL, 10 backup codes, replay protection | Works across legacy, independent, versioned, and rotated keys | Verified by `tests/adminMfa.test.ts` & `tests/securityHardening.test.ts` | PASS |
| Image upload binary validator (PNG, JPEG, WebP, GIF) | Accepts valid images, blocks MIME mismatch, SVG, corruption, pixel bombs | Verified by `tests/securityHardening.test.ts` | PASS |
| Security headers, Report-Only CSP, CSRF checks, minimal `/api/health`, `/api/admin/health` auth gate | Expected headers present; bad origins & missing-CSRF cookie calls blocked with `403` | Verified by `tests/securityHardening.test.ts` | PASS |
| Live public website sections, theme toggle, resume download | Loads live data from Supabase cleanly | Requires live Supabase credentials & browser check | NOT TESTED |
| Live Admin OTP/MFA login, CMS CRUD, Supabase Storage upload, Resend delivery | End-to-end persistence & email delivery | Not executed to avoid sending real OTPs or mutating production data | NOT TESTED |
| Google AI Studio live preview & Vercel deployed edge headers | Embedded preview renders; Vercel edge serves headers | AI Studio dev server restarted cleanly; Vercel headers require deployed preview/staging check | NOT TESTED |

---

## H. SECURITY VALIDATION REPORT

| Security Check | Tool or Method | Result | Remaining Risk | Recommended Action |
| --- | --- | --- | --- | --- |
| Dependency vulnerabilities | `bun audit` (read-only) | 0 vulnerabilities in 227 packages | `package-lock.json` out of sync for npm-based builds | Regenerate `package-lock.json` cleanly on local machine (see Section I) |
| Public API `SELECT *` & secret exposure | Static regex scan + unit tests | 0 `SELECT *` in `public.ts`; 0 env var leaks in `public.ts` or `adminAuth.ts` | Direct PostgREST reads remain open until migration `011` is applied | Run `011_security_hardening.sql` in Supabase |
| CSRF & CORS validation | Isolated Express HTTP tests (`tests/securityHardening.test.ts`) | Cross-origin, wrong-port, malformed `Origin`, and missing-CSRF cookie admin `POST` all return `403`; no wildcard CORS `*` | Browser iframe flow with real cookies should be verified in staging | Test `/AdminLogin` inside AI Studio preview and production |
| Security headers & CSP | Isolated Express HTTP tests + `vercel.json` inspection | `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `no-store` on admin API, Report-Only CSP with SHA-256 script hash present | CSP is Report-Only (non-blocking) | Monitor browser console reports, then switch to enforced CSP |
| Rate limiting | Isolated unit tests + SQL migration inspection | Enforces limits with `Retry-After` and safe fallback | Cross-instance serverless sharing active only after migration `011` runs | Apply `011_security_hardening.sql` in Supabase |
| Image upload validation | Isolated binary signature tests (`tests/securityHardening.test.ts`) | Valid PNG/GIF/JPEG/WebP accepted; spoofing, SVG, corruption, and >8192px/>25MP rejected | Full codec decode (e.g., malformed middle scanlines) requires native decoder | Acceptable zero-dep balance for Vercel serverless |
| MFA key rotation readiness | Isolated crypto tests (`tests/securityHardening.test.ts`) | Legacy + `v1:` envelopes + rotation key fallback verified | Existing production secrets remain service-role-derived until `MFA_ENCRYPTION_KEY` is added | Plan optional migration to independent `MFA_ENCRYPTION_KEY` |
| Live DB/RLS/PostgREST & Edge Function tests | Not available in container (no live DB credentials, no Deno CLI) | Not executed | Unverified against production schema | Validate via staging Supabase project |

---

## I. MANUAL ACTIONS REQUIRED FROM ME

1. **Supabase SQL Migration (`011_security_hardening.sql`)**
   - Open Supabase Dashboard → **SQL Editor** → paste and execute `supabase/migrations/011_security_hardening.sql`.
   - Verify no errors and confirm `public.api_rate_limits` exists with RLS enabled.
   - Verify `anon` cannot select `admin_idle_timeout_minutes` from `public.website_configs`.

2. **Dependency Lockfile Sync (Recommended before next npm-based Vercel deploy)**
   - In a local clone (outside AI Studio, if you deploy via `npm ci`/`npm install`), regenerate `package-lock.json` cleanly using npm:
     ```bash
     npm install --package-lock-only
     npm audit
     ```
   - Review the diff, confirm `@types/qrcode`, `otpauth`, and `qrcode` are present with `sha512` integrity hashes and obsolete `@google/genai`/`ws` entries are gone, then commit `package-lock.json`.
   - Optionally pin `supabase/functions/process-escalations/index.ts` import from `@supabase/supabase-js@2` to `@supabase/supabase-js@2.119.2` and test via `supabase functions serve`.

3. **Artifact & `.gitignore` Hygiene Recommendations (Read-Only `SEC-10`)**
   - Existing `.gitignore` already excludes `node_modules/`, `dist/`, `.env`, `.env.*` (except `.env.example`), `.vercel`, `*.log`, and `public/assets/aistudio/`.
   - Suggested additions to `.gitignore` (not auto-modified here):
     ```gitignore
     .DS_Store
     Thumbs.db
     coverage/
     tmp/
     *.tmp
     *.bak
     ```
   - Keep `.aistudio/` untouched inside AI Studio; if mirroring to a public GitHub repo, consider excluding `.aistudio/` only in the external repo.
   - Verify no screenshots or scratch images under `public/assets/aistudio/` are referenced by production code before excluding them in `.vercelignore`.

4. **Vercel Environment Variables**
   - **No mandatory changes required.**
   - *(Optional future hardening)* Generate an independent 32-byte key with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` and add `MFA_ENCRYPTION_KEY` in Vercel Production/Preview env vars. Existing service-role-encrypted MFA records will continue decrypting automatically via fallback.

5. **Google AI Studio Configuration**
   - **No action required.**

6. **Deployment Sequence & Post-Deployment Verification**
   1. Run `supabase/migrations/011_security_hardening.sql` in Supabase.
   2. Deploy the updated application to Vercel.
   3. Confirm `GET /api/health` returns only `{ ok: true, status: "healthy", timestamp }`.
   4. Confirm `GET /api/portfolio` omits `admin_idle_timeout_minutes` and `legacy_import_completed`.
   5. Confirm `/admin` and `/AdminLogin` load, OTP + MFA login works, CMS edits save, image upload succeeds, contact form submits, and browser DevTools shows zero CSP report-only violations before promoting CSP from `Report-Only` to enforced.

7. **Rollback Procedure**
   - Revert the Git commit / redeploy previous Vercel deployment if needed.
   - If rolling back DB changes, run the rollback SQL in Section D.

---

## J. FINAL COMPATIBILITY CONFIRMATION

1. **Were any existing files deleted?** **NO.**
2. **Were any existing files renamed or moved?** **NO.**
3. **Was `.aistudio` modified?** **NO.**
4. **Was any existing functionality removed?** **NO.**
5. **Were any UI/UX changes introduced?** **NO.**
6. **Were any existing API contracts changed?** **YES (intentionally narrowed, backward-compatible for UI):** `GET /api/health` and `GET /api/public-config` removed internal diagnostic fields (`envValidation`, `integrations`, unused by frontend); `GET /api/portfolio` removed administrative columns (`admin_idle_timeout_minutes`, `legacy_import_completed`) from `websiteConfig`/`resumeConfig` while preserving all public fields; authenticated `GET /api/admin/health` added for diagnostics.
7. **Were any existing database records modified?** **NO.**
8. **Is existing MFA enrollment preserved?** **YES.** (Verified by automated unit test covering legacy service-role-derived secret decryption after introducing an independent key.)
9. **Are existing environment variables sufficient?** **YES.**
10. **Are additional paid services required?** **NO.**
11. **Is Google AI Studio preview working?** **NOT VERIFIED end-to-end in browser** (dev server compiles, lints, and restarts cleanly; `allowedHosts` and `frame-ancestors` preserve AI Studio preview domains).
12. **Is the application compatible with Vercel?** **YES** (production build succeeds, `api/index.ts` untouched, `vercel.json` headers valid, zero native dependencies added; regenerate `package-lock.json` if Vercel runs `npm ci`).
13. **Are any manual SQL migrations required?** **YES** (`supabase/migrations/011_security_hardening.sql` must be executed manually in Supabase SQL Editor to enable distributed rate limiting and column-level DB grants).
14. **Are there any remaining security risks?** **YES** (low/medium pending manual steps: `package-lock.json` drift, unapplied migration `011`, Report-Only CSP not yet enforced, optional `MFA_ENCRYPTION_KEY` not yet set, floating Edge Function import).
15. **Is the application ready for production?** **NOT VERIFIED / CONDITIONALLY READY** (apply migration `011`, reconcile `package-lock.json` if using npm, and run live staging/production smoke tests for OTP, MFA, CMS, image uploads, and contact delivery).
