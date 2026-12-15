-- 005_admin_mfa.sql
-- Idempotent migration adding Administrator TOTP Multi-Factor Authentication (MFA)

ALTER TABLE public.admin_configs
  ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS mfa_secret_enc TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS mfa_backup_codes_hash TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS mfa_last_used_step BIGINT,
  ADD COLUMN IF NOT EXISTS mfa_enrolled_at TIMESTAMPTZ;

DO $$
DECLARE
  v_conname TEXT;
BEGIN
  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  WHERE c.conrelid = 'public.otp_verifications'::regclass
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%purpose%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.otp_verifications DROP CONSTRAINT %I', v_conname);
  END IF;

  ALTER TABLE public.otp_verifications
    ADD CONSTRAINT otp_verifications_purpose_check
    CHECK (purpose IN ('ADMIN_LOGIN', 'VISITOR_VERIFY', 'ADMIN_MFA_CHALLENGE', 'ADMIN_MFA_ENROLL'));
END;
$$;
