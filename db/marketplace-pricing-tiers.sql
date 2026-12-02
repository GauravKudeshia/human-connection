-- Simulator-only pricing privileges. Legacy quotes and live eligibility have no dependency on these records.
CREATE INDEX IF NOT EXISTS mp_simulated_reviews_recent ON mp_reviews(created_at,customer_id);

CREATE TABLE IF NOT EXISTS mp_simulated_pricing_applications (
 id TEXT PRIMARY KEY, host_id TEXT NOT NULL REFERENCES mp_host_profiles(user_id),
 tier TEXT NOT NULL CHECK(tier IN ('ESTABLISHED','ELITE')),
 status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','DENIED')),
 reviewer_id TEXT REFERENCES mp_users(id), decision_reason TEXT, decision_at INTEGER,
 request_key TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(host_id,request_key),
 CHECK(reviewer_id IS NULL OR reviewer_id<>host_id),
 CHECK((status='PENDING' AND reviewer_id IS NULL AND decision_reason IS NULL AND decision_at IS NULL)
    OR (status<>'PENDING' AND reviewer_id IS NOT NULL AND decision_reason IS NOT NULL AND decision_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_simulated_pricing_one_pending
 ON mp_simulated_pricing_applications(host_id) WHERE status='PENDING';
CREATE INDEX IF NOT EXISTS mp_simulated_pricing_queue
 ON mp_simulated_pricing_applications(status,created_at);

CREATE TABLE IF NOT EXISTS mp_simulated_host_rates (
 revision INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
 host_id TEXT NOT NULL REFERENCES mp_host_profiles(user_id),
 tier TEXT NOT NULL CHECK(tier IN ('STARTER','ESTABLISHED','ELITE')),
 rate_cents INTEGER NOT NULL CHECK(rate_cents BETWEEN 1 AND 9007199254740991),
 actor_id TEXT NOT NULL REFERENCES mp_users(id), request_key TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('APPROVED','ELITE_RATE','SUSPENDED','REINSTATED')),
 reason TEXT, effective_at INTEGER NOT NULL, UNIQUE(actor_id,action,request_key)
);
CREATE INDEX IF NOT EXISTS mp_simulated_host_rates_history
 ON mp_simulated_host_rates(host_id,revision DESC);
CREATE TRIGGER IF NOT EXISTS mp_simulated_host_rates_no_update BEFORE UPDATE ON mp_simulated_host_rates
 BEGIN SELECT RAISE(ABORT,'Host rate history is append-only'); END;
CREATE TRIGGER IF NOT EXISTS mp_simulated_host_rates_no_delete BEFORE DELETE ON mp_simulated_host_rates
 BEGIN SELECT RAISE(ABORT,'Host rate history is append-only'); END;

CREATE TABLE IF NOT EXISTS mp_simulated_review_integrity (
 revision INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
 booking_id TEXT NOT NULL REFERENCES mp_reviews(booking_id),
 action TEXT NOT NULL CHECK(action IN ('EXCLUDE','RESTORE')),
 reviewer_id TEXT NOT NULL REFERENCES mp_users(id), reason TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mp_simulated_review_integrity_lookup
 ON mp_simulated_review_integrity(booking_id,revision DESC);
CREATE TRIGGER IF NOT EXISTS mp_simulated_review_integrity_no_update BEFORE UPDATE ON mp_simulated_review_integrity
 BEGIN SELECT RAISE(ABORT,'Review integrity history is append-only'); END;
CREATE TRIGGER IF NOT EXISTS mp_simulated_review_integrity_no_delete BEFORE DELETE ON mp_simulated_review_integrity
 BEGIN SELECT RAISE(ABORT,'Review integrity history is append-only'); END;

CREATE TABLE IF NOT EXISTS mp_simulated_pricing_appeals (
 id TEXT PRIMARY KEY, host_id TEXT NOT NULL REFERENCES mp_host_profiles(user_id),
 subject_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('APPLICATION','SUSPENSION','REVIEW')),
 reason TEXT NOT NULL, request_key TEXT NOT NULL, created_at INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','DENIED')),
 reviewer_id TEXT REFERENCES mp_users(id), decision_reason TEXT, decision_at INTEGER,
 UNIQUE(host_id,kind,subject_id), UNIQUE(host_id,request_key),
 CHECK(reviewer_id IS NULL OR reviewer_id<>host_id),
 CHECK((status='PENDING' AND reviewer_id IS NULL AND decision_reason IS NULL AND decision_at IS NULL)
    OR (status<>'PENDING' AND reviewer_id IS NOT NULL AND decision_reason IS NOT NULL AND decision_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS mp_simulated_pricing_appeal_queue
 ON mp_simulated_pricing_appeals(status,created_at);
