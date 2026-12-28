-- Last scheduled read-only check. No provider identifiers, keys, URLs or raw API output.
CREATE TABLE IF NOT EXISTS mp_beta_provider_check (
  provider TEXT PRIMARY KEY CHECK(provider='daily'),
  release TEXT NOT NULL, checked_at INTEGER NOT NULL, result TEXT NOT NULL
);
