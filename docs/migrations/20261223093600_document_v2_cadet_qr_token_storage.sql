-- Document the V2 QR token storage contract.
-- The application stores only a SHA-256 digest. V2 signing key is distinct
-- from the original production V1 signing key.
COMMENT ON COLUMN rotc_v5_stage.cadets.qr_token_hash IS
  'SHA-256 hash of the V2 permanent ROTC QR token. Raw token and V1 signing secret are never stored or reused; V2 signing uses a dedicated key.';
