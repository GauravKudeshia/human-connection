export function seedStaffQueueHistory(f) {
  const user = f.db.sqlite.prepare("INSERT INTO mp_users(id,provider_subject,display_name,created_at) VALUES(?,?,?,?)");
  const profile = f.db.sqlite.prepare(`INSERT INTO mp_host_profiles
    (user_id,display_name,biography,languages,formats,styles,status,policy_version,training_version,created_at,updated_at)
    VALUES(?,?,'Fixture biography','["en"]','["audio"]','[]',?,'fixture','fixture',?,?)`);
  const privacy = f.db.sqlite.prepare(`INSERT INTO mp_privacy_deletions
    (id,user_id,request_key,receipt_hash,status,requested_at,next_attempt_at)
    VALUES(?,?,?,?,?,?,?)`);
  const booking = f.db.sqlite.prepare(`INSERT INTO mp_bookings
    (id,customer_id,host_id,request_key,fingerprint,experience,duration,format,language,quote,amount_cents,currency,status,expires_at,created_at,updated_at)
    VALUES(?,?,?,?,'fixture','laugh',15,'audio','en','{}',1000,'USD','COMPLETED',?,?,?)`);
  for (let i = 0; i < 104; i++) {
    const id = `queue-${String(i).padStart(3, "0")}`;
    user.run(id, id, id, f.clock() + i);
    profile.run(id, id, i < 101 ? "APPROVED" : ["SUBMITTED", "IDENTITY_PENDING", "REVIEW_PENDING"][i - 101], f.clock() + i, f.clock() + i);
    privacy.run(id, id, id, `private-receipt-${id}`, i < 101 ? "COMPLETED" : ["FAILED", "WAITING", "REQUESTED"][i - 101], f.clock() + i, f.clock() + i);
    booking.run(id, f.customer.id, id, id, f.clock() + i, f.clock() + i, f.clock() + i);
  }
  f.db.sqlite.prepare(`INSERT INTO mp_privacy_holds
    (id,request_id,user_id,scope,reason,status,created_by,created_at,request_key)
    VALUES('active-hold','queue-101','queue-101','SAFETY','Private explanation','ACTIVE',?,?,'active'),
      ('released-hold','queue-101','queue-101','ALL','Private explanation','RELEASED',?,?,'released')`)
    .run(f.admin.id, f.clock(), f.admin.id, f.clock());
}
