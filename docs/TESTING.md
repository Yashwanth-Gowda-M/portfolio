# Verification & Testing Matrix

## 1. Automated Verification Executed in Workspace

| Check | Command / Target | Expected Result |
| --- | --- | --- |
| TypeScript & Vite Production Build | `npm run build` (`vite build && tsc --noEmit`) | Succeeds with zero TypeScript/Vite errors without `NEXT_PUBLIC_APP_URL` |
| Static Type Lint | `npm run lint` (`tsc --noEmit`) | Zero type errors across server, Vercel API, and React/TS clients |
| Automated Auth, MFA & Removal Tests | `npm test` (`tsx --test tests/**/*.test.ts`) | Verifies Resend Admin OTP flow, TOTP MFA encryption/replay/backup codes, and confirms AI assistant/visitor chat removal |
| Startup Without `NEXT_PUBLIC_APP_URL` | Boot `server.ts` & inspect `/api/health` | Runs cleanly; `envValidation` checks only the 7 required variables and never requests `NEXT_PUBLIC_APP_URL` |
| Protected Admin APIs | `GET /api/admin/overview`, `/api/admin/cms/all`, `/api/admin/settings` without session cookie | Rejected with HTTP `401 Unauthorized` |
| Production Bundle Scan | Scan `dist/public` | Zero occurrences of `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, or hardcoded portfolio `DATA` |

---

## 2. Live Email, MFA & Auth Tests

1. **Test 1 – Authorized Administrator (`ADMIN_EMAIL`)**:
   - Submit `ADMIN_EMAIL` on `/AdminLogin`.
   - Expected: 6-digit OTP arrives at `ADMIN_EMAIL` from `OTP_FROM_EMAIL` (`admin@<custom_domain>`) directly via Resend with subject `Admin Portal – Login Verification`; entering the 6-digit code creates a verified DB-backed admin session and opens `/admin` (or prompts for TOTP MFA if enabled).
2. **Test 2 – Admin Settings TOTP MFA Enrollment & Login**:
   - Open `/admin` → **Settings** → **Enable Authenticator MFA**, scan the QR code in an authenticator app, and confirm with a 6-digit code.
   - Expected: 10 one-time backup codes are shown once; signing out and logging back in prompts for the 6-digit authenticator code (or a one-time backup code) before granting access.
3. **Test 3 – Unauthorized Visitor**:
   - Submit any other email on `/AdminLogin`.
   - Expected: Immediate HTTP `403` with exact message `"You are not allowed to access the administrator portal."`, zero OTP sent to that address, zero account/session created, `UNAUTHORIZED_ADMIN_LOGIN` (`HIGH`) row recorded in `security_events`, and Resend delivers `Security Alert – Unauthorized Admin Portal Access` from `security@<custom_domain>` (`SECURITY_FROM_EMAIL`) to `ADMIN_EMAIL`.
4. **Test 4 – Incorrect OTP**:
   - Request OTP as `ADMIN_EMAIL` and submit an incorrect 6-digit code.
   - Expected: Access denied (`401`), `ADMIN_OTP_INVALID` recorded in `security_events`, repeated failures escalate to `HIGH` severity + `429` lockout.
5. **Test 5 – Protected Admin APIs**:
   - Call `/api/admin/overview`, `/api/admin/cms/all`, and `/api/admin/settings` without cookie.
   - Expected: All rejected server-side (`401`).
6. **Test 6 – Missing `NEXT_PUBLIC_APP_URL`**:
   - Deploy/run without `NEXT_PUBLIC_APP_URL`.
   - Expected: Build succeeds, app runs cleanly on Vercel URL and locally, zero missing-URL error.
