# Production Deployment Guide

This guide covers deploying the three-tier portfolio application to **Supabase**, **Resend**, **Google Gemini**, and **Vercel**—working immediately on your initial Vercel URL and ready for a custom domain later with zero code changes.

---

## 1. Environment Variables (No `NEXT_PUBLIC_APP_URL` Required)

Configure strictly these variables from `.env.example` in **Vercel → Project → Settings → Environment Variables**:

| Variable | Exposure | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public | Supabase Auth OTP & browser Realtime anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server Only** | Full DB, Storage, RPC access, and session HMAC key derivation |
| `ADMIN_EMAIL` | **Server Only** | Authorized administrator Gmail address (also receives all security & visitor alert emails) |
| `RESEND_API_KEY` | **Server Only** | Resend server-side API key |
| `OTP_FROM_EMAIL` | **Server Only** | Admin OTP & admin notification sender address (`admin@<your-custom-domain>`) |
| `USER_VERIFY_EMAIL` | **Server Only** | AI assistant visitor verification OTP sender address (`verify@<your-custom-domain>`) |
| `SECURITY_FROM_EMAIL` | **Server Only** | Security alert sender address (`security@<your-custom-domain>`) |
| `GEMINI_API_KEY` | **Server Only** | Server-side Gemini API key |

> **Vercel & Custom Domain Compatibility**:
> - `NEXT_PUBLIC_APP_URL` is intentionally **not** required. All frontend API requests use relative paths (`/api/*`), and any absolute links inside server emails derive the active deployment origin dynamically from incoming request headers or Vercel's runtime `VERCEL_URL`.
> - **Vercel "Sensitive" Toggle (`visibility: secret`)**: Vercel does **not** allow marking `NEXT_PUBLIC_*` variables as Sensitive (`Environment variables with a public framework prefix cannot use 'visibility: secret'`). Leave **Sensitive OFF** for `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`, or name them `SUPABASE_URL` and `SUPABASE_ANON_KEY` instead (both are supported by the server).

---

## 2. Supabase Database, RLS, Storage & Automatic Escalation Scheduler

The 5-minute chat escalation timeout runs **inside Supabase PostgreSQL via `pg_cron`** (`SELECT public.process_due_escalations();` every minute), so it runs reliably even when the visitor goes offline and requires **zero Vercel Pro Cron Jobs** (100% compatible with the **Vercel Hobby** plan).

1. **Enable `pg_cron` Extension in Supabase** (recommended before running migration 004):
   - Open Supabase Dashboard → **Database → Extensions**.
   - Search for `pg_cron` and enable it if it is not already active.
2. **Run SQL migrations in order** inside the Supabase SQL Editor:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/002_rls_and_functions.sql`
   - `supabase/migrations/003_optional_pg_cron.sql`
   - `supabase/migrations/004_supabase_escalation_scheduler.sql`
3. **Verify the `pg_cron` job in Supabase SQL Editor**:
   ```sql
   SELECT jobid, jobname, schedule, command, active
   FROM cron.job
   WHERE jobname = 'process-due-escalations-every-minute';
   ```
   If `pg_cron` was enabled *after* running `004`, run only the `cron.schedule(...)` block at the bottom of `004_supabase_escalation_scheduler.sql`.
4. **Optional Authenticated Edge Function (`process-escalations`)**:
   - The `supabase/functions/process-escalations/index.ts` Edge Function is no longer required for scheduling because `pg_cron` invokes `public.process_due_escalations()` directly. If deployed, do **not** use `--no-verify-jwt`; callers must present the `SUPABASE_SERVICE_ROLE_KEY` Bearer token.
5. **Verify Realtime**:
   Confirm `chat_messages`, `visitor_sessions`, `unanswered_questions`, and `security_events` appear under **Database → Replication → supabase_realtime** so visitor and admin portals receive timeout and takeover updates automatically.

---

## 3. Resend Domain & DNS Verification (Required for All Sender Addresses)

`OTP_FROM_EMAIL` (`admin@yourdomain.com`), `USER_VERIFY_EMAIL` (`verify@yourdomain.com`), and `SECURITY_FROM_EMAIL` (`security@yourdomain.com`) belong to the same root domain verified in **Resend → Domains**:

1. In Resend, add your custom domain (`yourdomain.com`).
2. Add the DNS records Resend provides at your DNS provider (Cloudflare, Route 53, GoDaddy, Namecheap, etc.):
   - **SPF (`TXT`)**: `v=spf1 include:amazonses.com ~all` (or the exact `send.<yourdomain.com>` MX/TXT SPF record shown in Resend).
   - **DKIM (`TXT` / `CNAME`)**: All `resend._domainkey` records displayed in Resend.
   - **DMARC (`TXT`, `_dmarc.yourdomain.com`)**: `v=DMARC1; p=quarantine; rua=mailto:dmarc@yourdomain.com`
3. Wait until Resend shows **Verified**. Once verified, **any** address on that domain—including `admin@yourdomain.com`, `verify@yourdomain.com`, and `security@yourdomain.com`—is authorized to send without separate per-mailbox DNS setup.

---

## 4. Admin OTP Authentication (Direct via Resend, Zero Supabase Magic Links)

Admin login OTPs on `/AdminLogin` are generated server-side as **6-digit numeric passcodes**, stored as salted HMAC hashes in `otp_verifications` (`purpose = 'ADMIN_LOGIN'`), and delivered **directly via Resend** (`RESEND_API_KEY`) from `OTP_FROM_EMAIL` (`admin@<custom_domain>`) to `ADMIN_EMAIL` with subject `Admin Portal – Login Verification`.

- No Supabase Custom SMTP or Supabase Magic Link email template editing is required.
- Supabase Public Signups can remain disabled in **Authentication → Sign In / Providers → User Signups**.

---

## 5. Three Separate Email Flows Summary

| Purpose | From Address | Recipient | Transport |
| --- | --- | --- | --- |
| **Admin OTP (6-digit code)** | `OTP_FROM_EMAIL` (`admin@yourdomain.com`) | `ADMIN_EMAIL` | Resend Server-Side API |
| **AI Assistant Visitor OTP** | `USER_VERIFY_EMAIL` (`verify@yourdomain.com`) | Visitor email | Resend Server-Side API |
| **Unauthorized Access Security Alert** | `SECURITY_FROM_EMAIL` (`security@yourdomain.com`) | `ADMIN_EMAIL` | Resend Server-Side API |
| **Admin Escalation & New Visitor Notifications** | `OTP_FROM_EMAIL` (`admin@yourdomain.com`) | `ADMIN_EMAIL` | Resend Server-Side API |
