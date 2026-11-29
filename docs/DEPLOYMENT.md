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
| `RESEND_API_KEY` | **Server Only** | Resend server-side API key (used for security alerts & visitor OTPs) |
| `OTP_FROM_EMAIL` | **Server Only** | OTP sender address (`admin@<your-custom-domain>`) |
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

## 3. Resend Domain & DNS Verification (Required for Both Sender Addresses)

Both `OTP_FROM_EMAIL` (`admin@yourdomain.com`) and `SECURITY_FROM_EMAIL` (`security@yourdomain.com`) belong to the same root domain verified in **Resend → Domains**:

1. In Resend, add your custom domain (`yourdomain.com`).
2. Add the DNS records Resend provides at your DNS provider (Cloudflare, Route 53, GoDaddy, Namecheap, etc.):
   - **SPF (`TXT`)**: `v=spf1 include:amazonses.com ~all` (or the exact `send.<yourdomain.com>` MX/TXT SPF record shown in Resend).
   - **DKIM (`TXT` / `CNAME`)**: All `resend._domainkey` records displayed in Resend.
   - **DMARC (`TXT`, `_dmarc.yourdomain.com`)**: `v=DMARC1; p=quarantine; rua=mailto:dmarc@yourdomain.com`
3. Wait until Resend shows **Verified**. Once verified, **any** address on that domain—including both `admin@yourdomain.com` and `security@yourdomain.com`—is authorized to send without separate per-mailbox DNS setup.

---

## 4. Configuring Resend SMTP in Supabase Auth (Admin OTP Flow)

Admin login OTPs are issued and verified by **Supabase Auth** and delivered through **Resend SMTP** with sender `admin@<custom_domain>` and subject `Admin Portal – Login Verification`:

1. **Disable Public Signups**:
   - In Supabase Dashboard → **Authentication → Sign In / Providers → User Signups**, toggle **Allow new users to sign up** to **OFF** (the backend validates `ADMIN_EMAIL` first and provisions only `ADMIN_EMAIL` via Service Role if needed).
2. **Enable Custom SMTP (Resend)**:
   - Go to **Authentication → SMTP Settings** (or Project Settings → Auth → SMTP) and enable **Custom SMTP**:
     - **Sender email**: `admin@yourdomain.com` (must match `OTP_FROM_EMAIL`)
     - **Sender name**: `Admin Portal`
     - **Host**: `smtp.resend.com`
     - **Port**: `465` (SSL) or `587` (STARTTLS)
     - **Username**: `resend`
     - **Password**: Your `RESEND_API_KEY` (`re_...`)
3. **Configure the OTP Email Template**:
   - Go to **Authentication → Emails → Magic Link**.
   - **Subject**: `Admin Portal – Login Verification`
   - **Body**: Include `{{ .Token }}` so Supabase sends the 6-digit OTP code (which `/AdminLogin` verifies via `supabase.auth.verifyOtp({ email, token, type: 'email' })`).
4. **Configure Auth URLs (Initial Vercel → Custom Domain Later)**:
   - Initially set **Authentication → URL Configuration → Site URL** to `https://<your-project>.vercel.app`.
   - Under **Redirect URLs**, add `https://<your-project>.vercel.app/**`.
   - When you attach your custom domain later in Vercel, simply update **Site URL** to `https://<your-custom-domain>` and add `https://<your-custom-domain>/**` in Supabase—no code changes required.

---

## 5. Two Separate Email Flows Summary

| Purpose | From Address | Recipient | Transport |
| --- | --- | --- | --- |
| **Admin OTP** | `OTP_FROM_EMAIL` (`admin@yourdomain.com`) | `ADMIN_EMAIL` | Supabase Auth → Resend SMTP |
| **Unauthorized Access Security Alert** | `SECURITY_FROM_EMAIL` (`security@yourdomain.com`) | `ADMIN_EMAIL` | Resend Server-Side API |
| **Visitor Chat OTP & Admin Escalation Emails** | `OTP_FROM_EMAIL` (`admin@yourdomain.com`) | Visitor / `ADMIN_EMAIL` | Resend Server-Side API |
