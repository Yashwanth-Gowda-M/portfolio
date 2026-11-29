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

> **Vercel & Custom Domain Compatibility**: `NEXT_PUBLIC_APP_URL` is intentionally **not** required. All frontend API requests use relative paths (`/api/*`), and any absolute links inside server emails derive the active deployment origin dynamically from incoming request headers or Vercel's runtime `VERCEL_URL`.

---

## 2. Supabase Database, RLS, Storage & Edge Functions

1. **Run SQL migrations in order** inside the Supabase SQL Editor:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/002_rls_and_functions.sql`
   - *(Optional)* `supabase/migrations/003_optional_pg_cron.sql`
2. **Deploy the Escalation Edge Function** (optional redundancy alongside Vercel Cron):
   ```bash
   supabase functions deploy process-escalations --no-verify-jwt
   ```
3. **Verify Realtime**:
   Confirm `chat_messages`, `visitor_sessions`, `unanswered_questions`, and `security_events` appear under **Database → Replication → supabase_realtime**.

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
