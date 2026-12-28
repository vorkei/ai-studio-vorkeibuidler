-- 031_sessions_and_share_owner.sql
-- session_version: reset hesla ju zvýši a tým zneplatní všetky skôr vydané JWT.
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;

-- Share zaniká s účtom vlastníka. Legacy riadky (owner_id NULL) ostávajú nedotknuté.
ALTER TABLE public_instant_shares DROP CONSTRAINT IF EXISTS public_instant_shares_owner_id_fkey;
ALTER TABLE public_instant_shares ADD CONSTRAINT public_instant_shares_owner_id_fkey
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE;
