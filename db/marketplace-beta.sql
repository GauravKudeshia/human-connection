-- Closed beta only. No raw invitation addresses, session tokens or identity documents.
CREATE TABLE IF NOT EXISTS mp_beta_access (
 id TEXT PRIMARY KEY, email_hash TEXT, subject_hash TEXT, user_id TEXT REFERENCES mp_users(id),
 inviter_id TEXT REFERENCES mp_users(id), created_at INTEGER NOT NULL, expires_at INTEGER,
 accepted_at INTEGER, policy_version TEXT, revoked_at INTEGER, acceptance_id TEXT UNIQUE, revocation_id TEXT UNIQUE,
 CHECK(id='owner' OR (inviter_id IS NOT NULL AND expires_at IS NOT NULL)),
 CHECK((user_id IS NULL AND accepted_at IS NULL) OR (user_id IS NOT NULL AND accepted_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_beta_active_address ON mp_beta_access(email_hash) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS mp_beta_active_identity ON mp_beta_access(subject_hash) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS mp_beta_pending ON mp_beta_access(created_at,id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS mp_beta_expiry ON mp_beta_access(expires_at) WHERE revoked_at IS NULL AND accepted_at IS NULL;
CREATE INDEX IF NOT EXISTS mp_beta_user ON mp_beta_access(user_id);
CREATE TRIGGER IF NOT EXISTS mp_beta_close AFTER UPDATE OF status ON mp_users
WHEN NEW.status='CLOSED'
BEGIN
 UPDATE mp_beta_access SET revoked_at=coalesce(revoked_at,unixepoch()*1000),email_hash=NULL,subject_hash=NULL WHERE user_id=NEW.id;
END;

-- A separate, invitation-specific record. Never write provider or payout evidence.
CREATE TABLE IF NOT EXISTS mp_beta_host_checks (
 host_id TEXT PRIMARY KEY REFERENCES mp_host_profiles(user_id),
 invite_id TEXT NOT NULL REFERENCES mp_beta_access(id),
 reviewer_id TEXT NOT NULL REFERENCES mp_users(id),
 review_id TEXT NOT NULL UNIQUE, reviewed_at INTEGER NOT NULL,
 CHECK(host_id<>reviewer_id)
);
CREATE TRIGGER IF NOT EXISTS mp_beta_review_withdrawn AFTER UPDATE OF status ON mp_host_profiles
WHEN NEW.status<>'APPROVED'
BEGIN
 DELETE FROM mp_beta_host_checks WHERE host_id=NEW.user_id;
END;
CREATE TRIGGER IF NOT EXISTS mp_beta_host_access_revoked AFTER UPDATE OF revoked_at ON mp_beta_access
WHEN NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL
BEGIN
 UPDATE mp_host_profiles SET status='SUSPENDED',updated_at=MAX(updated_at+1,NEW.revoked_at)
 WHERE user_id=NEW.user_id AND EXISTS(SELECT 1 FROM mp_beta_host_checks WHERE invite_id=NEW.id);
END;
