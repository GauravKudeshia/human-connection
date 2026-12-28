-- Transient card state for simulated two-person conversations only.
-- No answer text, participant IDs, history, or scoring.
CREATE TABLE IF NOT EXISTS mp_shared_turns (
  booking_id TEXT PRIMARY KEY REFERENCES mp_bookings(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK(revision>=0),
  kind TEXT NOT NULL CHECK(kind IN ('pick','pace')),
  guest_choice INTEGER,
  host_choice INTEGER,
  expires_at INTEGER NOT NULL,
  CHECK((kind='pick' AND (guest_choice IS NULL OR guest_choice IN (0,1))
         AND (host_choice IS NULL OR host_choice IN (0,1)))
        OR (kind='pace' AND host_choice IS NULL AND (guest_choice IS NULL OR guest_choice IN (0,1,2))))
);
CREATE INDEX IF NOT EXISTS mp_shared_turn_expiry ON mp_shared_turns(expires_at);
