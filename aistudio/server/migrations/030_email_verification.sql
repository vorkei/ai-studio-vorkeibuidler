-- 030_email_verification.sql
-- P0 (R1 F-03): verifikácia e-mailu. Google auto-link sa povolí IBA na účty
-- s email_verified_at (inak by predregistrácia cudzieho e-mailu s útočníkovým
-- heslom umožnila prevzatie účtu cez Google prihlásenie). Reset hesla a
-- verify-email token označia účet ako verifikovaný (dôkaz vlastníctva adresy).
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_user_id ON email_verification_tokens(user_id);
