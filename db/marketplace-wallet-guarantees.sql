-- Customer satisfaction claims for simulated wallet sessions only.
-- The claim and both ledger reversals commit in one SQLite statement/transaction.
CREATE TABLE IF NOT EXISTS mp_wallet_guarantees (
 id TEXT PRIMARY KEY,
 booking_id TEXT NOT NULL UNIQUE REFERENCES mp_wallet_calls(booking_id),
 customer_id TEXT NOT NULL REFERENCES mp_users(id),
 request_key TEXT NOT NULL,
 requested_at INTEGER NOT NULL,
 deadline_at INTEGER NOT NULL CHECK(requested_at<=deadline_at),
 base_cents INTEGER NOT NULL CHECK(base_cents>=0),
 tip_cents INTEGER NOT NULL CHECK(tip_cents>=0),
 CHECK(base_cents+tip_cents>0),
 UNIQUE(customer_id,request_key)
);
CREATE TRIGGER IF NOT EXISTS mp_wallet_guarantees_no_update BEFORE UPDATE ON mp_wallet_guarantees
 BEGIN SELECT RAISE(ABORT,'Simulated refund claims are immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_wallet_guarantees_no_delete BEFORE DELETE ON mp_wallet_guarantees
 BEGIN SELECT RAISE(ABORT,'Simulated refund claims are immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_wallet_guarantee_settle AFTER INSERT ON mp_wallet_guarantees
 BEGIN
  INSERT INTO mp_wallet_ledger(id,customer_id,booking_id,actor_id,request_key,kind,
    amount_cents,wallet_delta_cents,host_cents,platform_cents,reference_id,reason,created_at)
   SELECT lower(hex(randomblob(16))),NEW.customer_id,NEW.booking_id,NEW.customer_id,
    'system:guarantee:base:'||NEW.id,'SERVICE_REFUND',NEW.base_cents,NEW.base_cents,
    -COALESCE(SUM(host_cents),0),-COALESCE(SUM(platform_cents),0),NEW.id,
    'Seven-day simulated satisfaction guarantee',NEW.requested_at
   FROM mp_wallet_ledger WHERE booking_id=NEW.booking_id AND kind IN ('USAGE','SERVICE_REFUND')
   HAVING NEW.base_cents>0;
  INSERT INTO mp_wallet_ledger(id,customer_id,booking_id,actor_id,request_key,kind,
    amount_cents,wallet_delta_cents,tip_cents,reference_id,reason,created_at)
   SELECT lower(hex(randomblob(16))),NEW.customer_id,NEW.booking_id,NEW.customer_id,
    'system:guarantee:tip:'||NEW.id,'TIP_REFUND',NEW.tip_cents,NEW.tip_cents,-NEW.tip_cents,NEW.id,
    'Seven-day simulated satisfaction guarantee',NEW.requested_at
   WHERE NEW.tip_cents>0;
 END;
