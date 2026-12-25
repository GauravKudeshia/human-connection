-- Single owner per isolated beta. No plaintext seeds, recovery codes or login tokens.
CREATE TABLE IF NOT EXISTS mp_owner_mfa (
 slot TEXT PRIMARY KEY,
 subject_hash TEXT NOT NULL,
 generation TEXT, active_cipher TEXT, last_step INTEGER,
 recovery_hashes TEXT NOT NULL DEFAULT '[]',
 challenge_hash TEXT, challenge_until INTEGER, pending_cipher TEXT,
 attempts INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL,
 CHECK ((generation IS NULL) = (active_cipher IS NULL)),
 CHECK ((challenge_hash IS NULL) = (challenge_until IS NULL))
);
CREATE TRIGGER IF NOT EXISTS mp_owner_mfa_revoke AFTER UPDATE OF revoked_at ON mp_beta_access
WHEN NEW.id='owner' AND NEW.revoked_at IS NOT NULL
BEGIN
 DELETE FROM mp_owner_mfa;
END;
