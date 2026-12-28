-- One bounded operational record, containing no customer or provider data.
CREATE TABLE IF NOT EXISTS mp_maintenance_state (
 name TEXT PRIMARY KEY CHECK(name='marketplace'),
 run_id TEXT NOT NULL,
 started_at INTEGER NOT NULL,
 finished_at INTEGER,
 last_success_at INTEGER,
 status TEXT NOT NULL CHECK(status IN ('RUNNING','PASSED','FAILED')),
 failed_tasks TEXT NOT NULL DEFAULT '[]'
);
