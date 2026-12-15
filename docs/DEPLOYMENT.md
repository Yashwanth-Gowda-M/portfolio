# Production Deployment Guide

This guide covers deploying the three-tier portfolio application to **Supabase**, **Resend**, and **Vercel**—working immediately on your initial Vercel URL and ready for a custom domain later with zero code changes.

---

## 1. Environment Variables (No `NEXT_PUBLIC_APP_URL` Required)

Configure strictly these variables from `.env.example` in **Vercel → Project → Settings → Environment Variables**:

| Variable | Exposure | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server Only** | Full DB, Storage, and session HMAC key derivation |
| `ADMIN_EMAIL` | **Server Only** | Authorized administrator Gmail address (also receives all security alert emails) |
| `RESEND_API_KEY` | **Server Only** | Resend server-side API key |
| `OTP_FROM_EMAIL` | **Server Only** | Admin OTP sender address (`admin@<your-custom-domain>`) |
| `SECURITY_FROM_EMAIL` | **Server Only** | Security alert sender address (`security@<your-custom-domain>`) |

> **Vercel & Custom Domain Compatibility**:
> - `NEXT_PUBLIC_APP_URL` is intentionally **not** required. All frontend API requests use relative paths (`/api/*`), and any absolute links inside server emails derive the active deployment origin dynamically from incoming request headers or Vercel's runtime `VERCEL_URL`.
> - **Vercel "Sensitive" Toggle (`visibility: secret`)**: Vercel does **not** allow marking `NEXT_PUBLIC_*` variables as Sensitive (`Environment variables with a public framework prefix cannot use 'visibility: secret'`). Leave **Sensitive OFF** for `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`, or name them `SUPABASE_URL` and `SUPABASE_ANON_KEY` instead (both are supported by the server).

---

## 2. Supabase Database & Storage

1. **Run SQL migrations in order** inside the Supabase SQL Editor:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/002_rls_and_functions.sql`
   - `supabase/migrations/005_admin_mfa.sql` (adds administrator TOTP MFA support)

---

## 3. Resend Domain & DNS Verification (Required for All Sender Addresses)

`OTP_FROM_EMAIL` (`admin@yourdomain.com`) and `SECURITY_FROM_EMAIL` (`security@yourdomain.com`) belong to the same root domain verified in **Resend → Domains**:

1. In Resend, add your custom domain (`yourdomain.com`).
2. Add the DNS records Resend provides at your DNS provider (Cloudflare, Route 53, GoDaddy, Namecheap, etc.):
   - **SPF (`TXT`)**: `v=spf1 include:amazonses.com ~all` (or the exact `send.<yourdomain.com>` MX/TXT SPF record shown in Resend).
   - **DKIM (`TXT` / `CNAME`)**: All `resend._domainkey` records displayed in Resend.
   - **DMARC (`TXT`, `_dmarc.yourdomain.com`)**: `v=DMARC1; p=quarantine; rua=mailto:dmarc@yourdomain.com`
3. Wait until Resend shows **Verified**. Once verified, **any** address on that domain—including `admin@yourdomain.com` and `security@yourdomain.com`—is authorized to send without separate per-mailbox DNS setup.

---

## 4. Admin OTP Authentication & TOTP MFA

Admin login OTPs on `/AdminLogin` are generated server-side as **6-digit numeric passcodes**, stored as salted HMAC hashes in `otp_verifications` (`purpose = 'ADMIN_LOGIN'`), and delivered **directly via Resend** (`RESEND_API_KEY`) from `OTP_FROM_EMAIL` (`admin@<custom_domain>`) to `ADMIN_EMAIL` with subject `Admin Portal – Login Verification`.

- **Authenticator MFA (TOTP)**: Can be enabled, managed, and disabled directly inside **`/admin` → Settings** without adding any extra environment variables (secrets are encrypted server-side using AES-256-GCM derived from `SUPABASE_SERVICE_ROLE_KEY`, or an optional `MFA_ENCRYPTION_KEY`).
- No Supabase Custom SMTP or Supabase Magic Link email template editing is required.
- Supabase Public Signups can remain disabled in **Authentication → Sign In / Providers → User Signups**.

---

## 5. Email Flows Summary

| Purpose | From Address | Recipient | Transport |
| --- | --- | --- | --- |
| **Admin OTP (6-digit code)** | `OTP_FROM_EMAIL` (`admin@yourdomain.com`) | `ADMIN_EMAIL` | Resend Server-Side API |
| **Unauthorized Access Security Alert** | `SECURITY_FROM_EMAIL` (`security@yourdomain.com`) | `ADMIN_EMAIL` | Resend Server-Side API |
