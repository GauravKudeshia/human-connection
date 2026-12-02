-- Simulated USD only. Each row is one immutable financial event, in minor units.
CREATE TABLE IF NOT EXISTS mp_wallet_ledger (
 id TEXT PRIMARY KEY,
 customer_id TEXT NOT NULL REFERENCES mp_users(id),
 booking_id TEXT REFERENCES mp_bookings(id),
 actor_id TEXT NOT NULL REFERENCES mp_users(id),
 request_key TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('FUNDING','USAGE','TIP','WALLET_REFUND','SERVICE_REFUND','TIP_REFUND','FUNDING_REVERSAL')),
 amount_cents INTEGER NOT NULL CHECK(amount_cents>0 AND typeof(amount_cents)='integer'),
 wallet_delta_cents INTEGER NOT NULL,
 host_cents INTEGER NOT NULL DEFAULT 0,
 platform_cents INTEGER NOT NULL DEFAULT 0,
 tip_cents INTEGER NOT NULL DEFAULT 0,
 fee_cents INTEGER NOT NULL DEFAULT 0 CHECK(fee_cents>=0),
 funding_option TEXT CHECK(funding_option IN ('5','10','20','custom')),
 reference_id TEXT,
 reason TEXT,
 created_at INTEGER NOT NULL,
 UNIQUE(actor_id,request_key),
 CHECK(CASE kind
  WHEN 'FUNDING' THEN wallet_delta_cents=amount_cents AND host_cents=0 AND platform_cents=0 AND tip_cents=0
  WHEN 'USAGE' THEN wallet_delta_cents=-amount_cents AND host_cents>=0 AND platform_cents>=0 AND host_cents+platform_cents=amount_cents AND tip_cents=0 AND fee_cents=0
  WHEN 'TIP' THEN wallet_delta_cents=-amount_cents AND tip_cents=amount_cents AND host_cents=0 AND platform_cents=0 AND fee_cents=0
  WHEN 'TIP_REFUND' THEN wallet_delta_cents=amount_cents AND tip_cents=-amount_cents AND host_cents=0 AND platform_cents=0 AND fee_cents=0
  WHEN 'SERVICE_REFUND' THEN wallet_delta_cents=amount_cents AND host_cents<=0 AND platform_cents<=0 AND host_cents+platform_cents=-amount_cents AND tip_cents=0
  ELSE wallet_delta_cents=-amount_cents AND host_cents=0 AND platform_cents=0 AND tip_cents=0 END)
);
CREATE INDEX IF NOT EXISTS mp_wallet_ledger_customer ON mp_wallet_ledger(customer_id,created_at);
CREATE INDEX IF NOT EXISTS mp_wallet_ledger_booking ON mp_wallet_ledger(booking_id,kind);
CREATE UNIQUE INDEX IF NOT EXISTS mp_wallet_single_tip ON mp_wallet_ledger(booking_id) WHERE kind='TIP';
CREATE TRIGGER IF NOT EXISTS mp_wallet_ledger_no_update BEFORE UPDATE ON mp_wallet_ledger
 BEGIN SELECT RAISE(ABORT,'Simulated ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS mp_wallet_ledger_no_delete BEFORE DELETE ON mp_wallet_ledger
 BEGIN SELECT RAISE(ABORT,'Simulated ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS mp_wallet_nonnegative BEFORE INSERT ON mp_wallet_ledger
 WHEN NEW.wallet_delta_cents+(SELECT COALESCE(SUM(wallet_delta_cents),0) FROM mp_wallet_ledger WHERE customer_id=NEW.customer_id)<0
 BEGIN SELECT RAISE(ABORT,'Insufficient simulated wallet funds'); END;

CREATE TABLE IF NOT EXISTS mp_wallet_funding (
 id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES mp_users(id),
 request_key TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK(amount_cents>0),
 funding_option TEXT NOT NULL CHECK(funding_option IN ('5','10','20','custom')),
 state TEXT NOT NULL CHECK(state IN ('PENDING','CONFIRMED','FAILED')),
 fee_cents INTEGER NOT NULL CHECK(fee_cents>=0), created_at INTEGER NOT NULL, confirmed_at INTEGER,
 booking_id TEXT REFERENCES mp_bookings(id), low_balance INTEGER NOT NULL DEFAULT 0 CHECK(low_balance IN (0,1)),
 UNIQUE(customer_id,request_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_wallet_funding_credit ON mp_wallet_ledger(reference_id) WHERE kind='FUNDING';
CREATE UNIQUE INDEX IF NOT EXISTS mp_wallet_funding_reversed ON mp_wallet_ledger(reference_id) WHERE kind='FUNDING_REVERSAL';
CREATE TABLE IF NOT EXISTS mp_wallet_schedule_quotes (
 reservation_id TEXT PRIMARY KEY REFERENCES mp_scheduled_reservations(id),
 quote TEXT NOT NULL CHECK(json_valid(quote) AND json_extract(quote,'$.model')='metered-wallet')
);
CREATE TABLE IF NOT EXISTS mp_wallet_calls (
 booking_id TEXT PRIMARY KEY REFERENCES mp_bookings(id),
 customer_id TEXT NOT NULL REFERENCES mp_users(id),
 host_id TEXT NOT NULL REFERENCES mp_users(id),
 status TEXT NOT NULL CHECK(status IN ('READY','RUNNING','ENDED')),
 rate_cents INTEGER NOT NULL CHECK(rate_cents>0),
 host_share_bps INTEGER NOT NULL CHECK(host_share_bps=8000),
 policy_version TEXT NOT NULL,
 starts_at INTEGER NOT NULL,
 ends_at INTEGER NOT NULL CHECK(ends_at>=starts_at),
 cursor_at INTEGER NOT NULL,
 idle_deadline INTEGER NOT NULL,
 customer_until INTEGER NOT NULL DEFAULT 0,
 host_until INTEGER NOT NULL DEFAULT 0,
 usage_ms INTEGER NOT NULL DEFAULT 0 CHECK(usage_ms>=0),
 charge_cents INTEGER NOT NULL DEFAULT 0 CHECK(charge_cents>=0),
 host_cents INTEGER NOT NULL DEFAULT 0 CHECK(host_cents>=0 AND host_cents<=charge_cents),
 revision INTEGER NOT NULL DEFAULT 0,
 reason TEXT,
 CHECK(customer_id<>host_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_wallet_active_customer ON mp_wallet_calls(customer_id) WHERE status<>'ENDED';
CREATE INDEX IF NOT EXISTS mp_wallet_active_expiry ON mp_wallet_calls(status,ends_at,idle_deadline);
CREATE TABLE IF NOT EXISTS mp_wallet_tip_choices (
 booking_id TEXT PRIMARY KEY REFERENCES mp_wallet_calls(booking_id),
 selected_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS mp_wallet_refund_on_closure AFTER UPDATE OF status ON mp_users
 WHEN OLD.status<>'CLOSED' AND NEW.status='CLOSED'
 BEGIN
  INSERT INTO mp_wallet_ledger(id,customer_id,actor_id,request_key,kind,amount_cents,wallet_delta_cents,reason,created_at)
    SELECT lower(hex(randomblob(16))),NEW.id,NEW.id,'system:closure','WALLET_REFUND',balance,-balance,
     'Return unused simulated funds at account closure',CAST(unixepoch('subsec')*1000 AS INTEGER)
    FROM (SELECT COALESCE(SUM(wallet_delta_cents),0) balance FROM mp_wallet_ledger WHERE customer_id=NEW.id)
    WHERE balance>0;
 END;
CREATE TRIGGER IF NOT EXISTS mp_wallet_refund_closed_credit AFTER INSERT ON mp_wallet_ledger
 WHEN NEW.wallet_delta_cents>0 AND EXISTS(SELECT 1 FROM mp_users WHERE id=NEW.customer_id AND status='CLOSED')
 BEGIN
  INSERT INTO mp_wallet_ledger(id,customer_id,actor_id,request_key,kind,amount_cents,wallet_delta_cents,reference_id,reason,created_at)
   VALUES(lower(hex(randomblob(16))),NEW.customer_id,NEW.customer_id,'system:closed-credit:'||NEW.id,
    'WALLET_REFUND',NEW.wallet_delta_cents,-NEW.wallet_delta_cents,NEW.id,'Credit returned after simulated account closure',NEW.created_at);
 END;
CREATE TRIGGER IF NOT EXISTS mp_wallet_call_charge AFTER UPDATE ON mp_wallet_calls
 WHEN NEW.charge_cents>OLD.charge_cents
 BEGIN
  INSERT INTO mp_wallet_ledger(id,customer_id,booking_id,actor_id,request_key,kind,amount_cents,wallet_delta_cents,host_cents,platform_cents,created_at)
   VALUES(lower(hex(randomblob(16))),NEW.customer_id,NEW.booking_id,NEW.customer_id,
    'system:usage:'||NEW.booking_id||':'||NEW.revision,'USAGE',
    NEW.charge_cents-OLD.charge_cents,OLD.charge_cents-NEW.charge_cents,
    NEW.host_cents-OLD.host_cents,(NEW.charge_cents-OLD.charge_cents)-(NEW.host_cents-OLD.host_cents),NEW.cursor_at);
 END;
CREATE TRIGGER IF NOT EXISTS mp_wallet_call_close AFTER UPDATE ON mp_wallet_calls
 WHEN OLD.status<>'ENDED' AND NEW.status='ENDED'
 BEGIN
  UPDATE mp_bookings SET status=CASE WHEN NEW.reason='SAFETY' THEN 'SAFETY_ENDED'
    WHEN NEW.usage_ms=0 THEN 'FAILED_SERVICE' ELSE 'COMPLETED' END,
    updated_at=NEW.cursor_at WHERE id=NEW.booking_id;
  DELETE FROM mp_host_claims WHERE booking_id=NEW.booking_id;
  INSERT INTO mp_booking_events(id,booking_id,actor_id,action,status,created_at)
    SELECT lower(hex(randomblob(16))),id,NULL,'wallet-finished',status,NEW.cursor_at FROM mp_bookings WHERE id=NEW.booking_id;
 END;
