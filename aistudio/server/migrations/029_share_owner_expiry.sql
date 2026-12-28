-- 029_share_owner_expiry.sql
-- P0 hardening instant share (forenzné nálezy F-01/F-02/F-03/F-07):
-- vlastníctvo share, expirácia a kvóty. Ownership sa vynucuje v aplikácii
-- (dotazy vždy filtrujú owner_id); legacy riadky s NULL owner_id/expires_at
-- sa zámerne NEservujú a nedajú sa prepísať — ide o neowned obsah bez
-- expiráace, ktorý je presne ten problém, ktorý táto migrácia odstraňuje.
ALTER TABLE public_instant_shares ADD COLUMN IF NOT EXISTS owner_id TEXT;
ALTER TABLE public_instant_shares ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_public_instant_shares_owner ON public_instant_shares(owner_id);
CREATE INDEX IF NOT EXISTS idx_public_instant_shares_expiry ON public_instant_shares(expires_at);
