-- Wallet guests use the existing demo invitation protocol and never receive a media grant.
DROP VIEW IF EXISTS mp_demo_guest_live_bookings;
CREATE VIEW mp_demo_guest_live_bookings AS
SELECT b.id,b.customer_id,b.host_id,b.expires_at,w.idle_deadline AS wallet_idle_deadline
 FROM mp_bookings b
 LEFT JOIN mp_payments p ON p.booking_id=b.id AND p.status='CAPTURED'
   AND p.amount_cents=b.amount_cents AND p.amount_cents>0 AND p.currency=b.currency
 LEFT JOIN mp_wallet_calls w ON w.booking_id=b.id
 JOIN mp_users customer ON customer.id=b.customer_id AND customer.status='ACTIVE'
 JOIN mp_users host ON host.id=b.host_id AND host.status='ACTIVE'
 JOIN mp_host_profiles h ON h.user_id=host.id AND h.status='APPROVED'
 JOIN mp_host_verifications v ON v.user_id=host.id AND v.status='VERIFIED'
   AND v.adult_verified=1 AND v.jurisdiction='US' AND v.payout_status='ELIGIBLE'
 WHERE b.status='LIVE'
   AND ((w.booking_id IS NULL AND p.id IS NOT NULL)
     OR (w.status='RUNNING' AND w.customer_id=b.customer_id AND w.host_id=b.host_id))
   AND EXISTS(SELECT 1 FROM mp_user_roles WHERE user_id=host.id AND role='host')
   AND NOT EXISTS(SELECT 1 FROM mp_blocks
     WHERE (owner_id=b.customer_id AND blocked_id=b.host_id)
        OR (owner_id=b.host_id AND blocked_id=b.customer_id));

CREATE TABLE IF NOT EXISTS mp_wallet_guest_presence (
 booking_id TEXT PRIMARY KEY REFERENCES mp_wallet_calls(booking_id),
 admitted_at INTEGER NOT NULL,
 left_at INTEGER CHECK(left_at IS NULL OR left_at>=admitted_at)
);

CREATE TRIGGER IF NOT EXISTS mp_wallet_guest_entered
AFTER UPDATE OF status ON mp_demo_guest_invitations
WHEN OLD.status='GUEST_WAITING' AND NEW.status='GUEST_ADMITTED'
BEGIN
 INSERT OR IGNORE INTO mp_wallet_guest_presence(booking_id,admitted_at)
 SELECT booking_id,NEW.updated_at FROM mp_wallet_calls WHERE booking_id=NEW.booking_id AND status='RUNNING';
END;

CREATE TRIGGER IF NOT EXISTS mp_wallet_guest_departed
AFTER UPDATE OF status ON mp_demo_guest_invitations
WHEN OLD.status='GUEST_ADMITTED' AND NEW.status IN ('REVOKED','GUEST_REMOVED','GUEST_LEFT','SESSION_ENDED')
BEGIN
 UPDATE mp_wallet_guest_presence SET left_at=MAX(admitted_at,NEW.updated_at)
 WHERE booking_id=NEW.booking_id AND left_at IS NULL;
END;
