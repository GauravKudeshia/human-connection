import { requireCondition as need, text } from "./errors.mjs";
import { allocationFor, affordableUsageMs, usageCharge, WALLET_PRICE_POLICY } from "./pricing.mjs";
import { compareFundingPatterns, estimateFundingFee, estimateWalletContribution, ILLUSTRATIVE_WALLET_FEE_POLICY } from "./wallet-fees.mjs";
import { satisfactionRefundDeadline } from "../refund-policy.mjs";

export const walletFunding = Object.freeze({
  minimumCents: 500,
  maximumCents: 20_000,
  options: Object.freeze([500, 1000, 2000]),
});
export function walletFeePolicyFromConfig(config) {
  if (!config.MARKETPLACE_WALLET_FEE_ILLUSTRATION) return ILLUSTRATIVE_WALLET_FEE_POLICY;
  const policy = JSON.parse(config.MARKETPLACE_WALLET_FEE_ILLUSTRATION);
  if (!policy || Array.isArray(policy) || typeof policy !== "object" ||
    (policy.currency !== undefined && policy.currency !== "USD") ||
    (policy.minorUnitDigits !== undefined && policy.minorUnitDigits !== 2))
    throw new Error("The wallet simulator supports only USD cents.");
  return { ...ILLUSTRATIVE_WALLET_FEE_POLICY, ...policy };
}
const leaseMs = 15_000;
const reconnectMs = 45_000;
const activeCall = "status<>'ENDED'";
const positive = (cents) => Number.isSafeInteger(cents) && cents > 0;
const amountDue = "COALESCE((SELECT SUM(wallet_delta_cents) FROM mp_wallet_ledger WHERE customer_id=mp_wallet_calls.customer_id),0)";
const keyUsable = (key) => typeof key === "string" && key.length > 0 && key.length <= 128 && !key.startsWith("system:");
const selection = (cents) => walletFunding.options.includes(cents) ? String(cents / 100) : "custom";
const sessionOwner = (row, actor) => row && (row.customer_id === actor.id || row.host_id === actor.id);
const participantPermission = `FROM mp_bookings b
  JOIN mp_users customer ON customer.id=b.customer_id
  JOIN mp_users host ON host.id=b.host_id
  LEFT JOIN mp_host_profiles profile ON profile.user_id=b.host_id
  LEFT JOIN mp_certifications cert ON cert.host_id=b.host_id AND cert.experience=b.experience
  WHERE b.status='LIVE' AND customer.status='ACTIVE' AND host.status='ACTIVE'
  AND profile.status='APPROVED' AND NOT EXISTS(SELECT 1 FROM mp_blocks
    WHERE (owner_id=b.customer_id AND blocked_id=b.host_id) OR (owner_id=b.host_id AND blocked_id=b.customer_id))`;

export function createWallet(db, {
  authorize,
  clock = Date.now,
  fundingOutcome = () => "CONFIRMED",
  feePolicy,
  mediaMicrosPerParticipantMinute = 0,
} = {}) {
  const sql = (query, ...values) => db.prepare(query).bind(...values);
  const first = (query, ...values) => sql(query, ...values).first();
  const all = async (query, ...values) => (await sql(query, ...values).all()).results;
  const balance = async (id) => (await first(
    "SELECT COALESCE(SUM(wallet_delta_cents),0) AS cents FROM mp_wallet_ledger WHERE customer_id=?", id,
  )).cents;
  const byBooking = (bookingId) => first("SELECT * FROM mp_wallet_calls WHERE booking_id=?", text(bookingId, 128));
  const byCustomer = (customerId) => first("SELECT * FROM mp_wallet_calls WHERE customer_id=? AND " + activeCall, customerId);
  const ledgerKey = (actor, key) => first("SELECT * FROM mp_wallet_ledger WHERE actor_id=? AND request_key=?", actor, key);
  const storeLedger = (data, guard = "", args = []) => sql(
    `INSERT INTO mp_wallet_ledger(id,customer_id,booking_id,actor_id,request_key,kind,
     amount_cents,wallet_delta_cents,host_cents,platform_cents,tip_cents,fee_cents,funding_option,reference_id,reason,created_at)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? ${guard} ON CONFLICT DO NOTHING`,
    data.id ?? crypto.randomUUID(), data.customer, data.booking ?? null, data.actor, data.key, data.kind,
    data.amount, data.delta, data.host ?? 0, data.platform ?? 0, data.tip ?? 0, data.fee ?? 0,
    data.option ?? null, data.reference ?? null, data.reason ?? null, data.now, ...args,
  );

  async function advance(current, { side, connected, reason, at = clock() } = {}) {
    for (let attempt = 0; attempt < 8; attempt++) {
      if (!current || current.status === "ENDED") return current;
      const permission = await first(
        `SELECT cert.status,cert.expires_at,cert.reviewed_at,cert.version ${participantPermission}
         AND b.id=?`, current.booking_id,
      );
      const safetyEnded = reason === "SAFETY" || permission?.status !== "APPROVED";
      const reviewedCutoff = reason === "SAFETY" ? current.cursor_at : permission?.reviewed_at ?? current.cursor_at;
      const now = Math.max(current.cursor_at, safetyEnded ? Math.min(at, reviewedCutoff) : at);
      const endsAt = Math.max(current.starts_at, Math.min(current.ends_at, permission?.expires_at ?? current.ends_at));
      const funds = await balance(current.customer_id);
      const maximum = affordableUsageMs(current.rate_cents, current.charge_cents + funds);
      const previouslyConnectedUntil = Math.min(current.customer_until, current.host_until);
      const graceDeadline = Math.max(current.idle_deadline, previouslyConnectedUntil + reconnectMs);
      const stop = Math.min(now, endsAt, graceDeadline);
      const overlap = Math.max(0, Math.min(stop, current.customer_until, current.host_until) - current.cursor_at);
      const usage = Math.min(maximum, current.usage_ms + overlap);
      const total = usageCharge(current.rate_cents, usage);
      const { hostCents } = allocationFor(total, current.host_share_bps);
      const bothConnected = stop < current.customer_until && stop < current.host_until;
      const lastOverlap = Math.min(stop, current.customer_until, current.host_until);
      let idle = overlap > 0 || bothConnected ? Math.max(current.idle_deadline, lastOverlap + reconnectMs) : current.idle_deadline;
      const next = {
        customer: current.customer_until,
        host: current.host_until,
      };
      if (side) next[side] = connected ? now + leaseMs : 0;
      const ready = next.customer > now && next.host > now;
      if (ready) idle = now + reconnectMs;
      const endReason = (safetyEnded ? "SAFETY" : reason) ||
        (usage >= maximum ? "BALANCE_EXHAUSTED" : null) ||
        (now >= endsAt ? "AVAILABILITY_ENDED" : null) ||
        (now >= graceDeadline ? "CONNECTION_EXPIRED" : null);
      const status = endReason ? "ENDED" : ready || current.status === "RUNNING" ? "RUNNING" : "READY";
      if (!side && !endReason && now === current.cursor_at && endsAt === current.ends_at) return current;
      const updated = await first(
        `UPDATE mp_wallet_calls SET customer_until=?,host_until=?,usage_ms=?,charge_cents=?,host_cents=?,
          status=?,cursor_at=?,idle_deadline=?,reason=?,ends_at=?,revision=revision+1
          WHERE booking_id=? AND revision=? AND ${amountDue}=?
          AND (?=1 OR EXISTS(SELECT 1 ${participantPermission} AND b.id=mp_wallet_calls.booking_id AND cert.status='APPROVED'
              AND cert.version=? AND cert.expires_at=?)) RETURNING *`,
        next.customer, next.host, usage, total, hostCents, status, now, idle, endReason, endsAt,
        current.booking_id, current.revision, funds, safetyEnded ? 1 : 0,
        permission?.version ?? null, permission?.expires_at ?? null,
      );
      if (updated) return updated;
      current = await byBooking(current.booking_id);
    }
    need(false, "CONCURRENT_UPDATE", "Wallet activity has changed. Try again.", 409);
  }

  async function callView(actor, current, now = clock()) {
    const side = current.customer_id === actor.id ? "customer" : "host";
    const ended = current.status === "ENDED";
    const isCustomer = side === "customer";
    const cents = isCustomer ? await balance(current.customer_id) : 0;
    const walletTime = isCustomer && !ended
      ? Math.max(0, affordableUsageMs(current.rate_cents, cents + current.charge_cents) - current.usage_ms) : 0;
    const remainingMs = Math.max(0, Math.min(current.ends_at - now, walletTime));
    const summary = await first(
      `SELECT COALESCE(SUM(tip_cents),0) tip,
       COALESCE(SUM(CASE WHEN kind='TIP' THEN amount_cents ELSE 0 END),0) tip_principal,
       COALESCE(SUM(CASE WHEN kind='TIP_REFUND' THEN amount_cents ELSE 0 END),0) tip_refund,
       COALESCE(SUM(CASE WHEN kind='SERVICE_REFUND' THEN amount_cents ELSE 0 END),0) refund
       FROM mp_wallet_ledger WHERE booking_id=?`, current.booking_id,
    );
    const noTip = await first("SELECT 1 AS found FROM mp_wallet_tip_choices WHERE booking_id=?", current.booking_id);
    const claim = await first("SELECT * FROM mp_wallet_guarantees WHERE booking_id=?", current.booking_id);
    const deadlineAt = ended ? satisfactionRefundDeadline(current.cursor_at) : null;
    const refundableCents = Math.max(0, current.charge_cents - summary.refund + summary.tip);
    return {
      simulated: true, bookingId: current.booking_id, side, status: current.status,
      rateCents: current.rate_cents, usageMs: current.usage_ms, chargeCents: current.charge_cents,
      policyVersion: current.policy_version, availableCents: ended ? cents : 0,
      reservedCents: ended ? 0 : cents,
      lowBalance: isCustomer && !ended && walletTime <= 120_000 && walletTime < current.ends_at - now,
      remainingMs, endsAt: current.ends_at, reason: current.reason,
      connected: !ended && current[side + "_until"] > now,
      otherConnected: !ended && current[side === "customer" ? "host_until" : "customer_until"] > now,
      tipCents: summary.tip, tipPrincipalCents: summary.tip_principal, tipRefundCents: summary.tip_refund,
      refundCents: summary.refund, tipDeclined: !!noTip && summary.tip_principal === 0,
      guarantee: {
        eligible: isCustomer && ended && !claim && refundableCents > 0 &&
          deadlineAt !== null && now >= current.cursor_at && now <= deadlineAt,
        deadlineAt, refundableCents,
        claim: claim ? { id: claim.id, requestedAt: claim.requested_at,
          baseCents: claim.base_cents, tipCents: claim.tip_cents } : null,
      },
    };
  }

  async function start(actor, bookingId) {
    await authorize(actor, ["customer"]);
    let current = await byBooking(bookingId);
    if (current?.customer_id === actor.id) return callView(actor, await advance(current));
    const booking = await first(
      `SELECT b.*,s.starts_at scheduled_start,s.ends_at scheduled_end,h.status host_status,cert.expires_at certification_end
       FROM mp_bookings b JOIN mp_host_claims claim ON claim.booking_id=b.id
       JOIN mp_host_profiles h ON h.user_id=b.host_id JOIN mp_users host ON host.id=b.host_id AND host.status='ACTIVE'
       JOIN mp_certifications cert ON cert.host_id=b.host_id AND cert.experience=b.experience AND cert.status='APPROVED'
       LEFT JOIN mp_scheduled_reservations s ON s.booking_id=b.id
       WHERE b.id=? AND b.customer_id=? AND NOT EXISTS(SELECT 1 FROM mp_blocks
       WHERE (owner_id=b.customer_id AND blocked_id=b.host_id) OR (owner_id=b.host_id AND blocked_id=b.customer_id))`,
      text(bookingId, 128), actor.id,
    );
    need(booking, "NOT_FOUND", "An accepted simulated reservation was not found.", 404);
    const quote = JSON.parse(booking.quote);
    const now = clock();
    need(booking.status === "ACCEPTED" && booking.expires_at > now &&
      booking.host_status === "APPROVED" && quote.model === WALLET_PRICE_POLICY.model &&
      quote.expiresAt > now,
      "SESSION_UNAVAILABLE", "The metered offer is no longer available.");
    need(!booking.scheduled_start || booking.scheduled_start <= now, "SCHEDULE_NOT_STARTED",
      "The reserved availability window has not started.");
    const endsAt = Math.min(now + booking.duration * 60_000, booking.scheduled_end ?? Infinity, booking.certification_end);
    need(endsAt > now, "SESSION_UNAVAILABLE", "The host's availability window has ended.");
    const minimum = Math.max(1, usageCharge(quote.rateCents, 1000));
    need(await balance(actor.id) >= minimum, "INSUFFICIENT_FUNDS", "Add simulated funds to start this conversation.", 409);
    await db.batch([
      sql(
        `INSERT INTO mp_wallet_calls(booking_id,customer_id,host_id,status,rate_cents,host_share_bps,policy_version,
         starts_at,ends_at,cursor_at,idle_deadline)
         SELECT id,customer_id,host_id,'READY',?,?,?,?,?,?,? FROM mp_bookings
         WHERE id=? AND customer_id=? AND status='ACCEPTED' AND expires_at>? AND quote=?
         AND EXISTS(SELECT 1 FROM mp_users WHERE id=mp_bookings.customer_id AND status='ACTIVE')
         AND EXISTS(SELECT 1 FROM mp_users WHERE id=mp_bookings.host_id AND status='ACTIVE')
         AND EXISTS(SELECT 1 FROM mp_host_claims WHERE booking_id=mp_bookings.id AND expires_at>?)
         AND EXISTS(SELECT 1 FROM mp_host_profiles WHERE user_id=mp_bookings.host_id AND status='APPROVED')
         AND EXISTS(SELECT 1 FROM mp_certifications WHERE host_id=mp_bookings.host_id AND experience=mp_bookings.experience
           AND status='APPROVED' AND expires_at>=?)
         AND NOT EXISTS(SELECT 1 FROM mp_blocks WHERE (owner_id=customer_id AND blocked_id=host_id)
         OR (owner_id=host_id AND blocked_id=customer_id))
         AND COALESCE((SELECT SUM(wallet_delta_cents) FROM mp_wallet_ledger WHERE customer_id=?),0)>=?
         ON CONFLICT DO NOTHING`,
        quote.rateCents, quote.hostShareBasisPoints, quote.version, now, endsAt, now, now + reconnectMs,
        booking.id, actor.id, now, booking.quote, now, endsAt, actor.id, minimum,
      ),
      sql(`UPDATE mp_bookings SET status='LIVE',expires_at=?,updated_at=?
        WHERE id=? AND status='ACCEPTED' AND EXISTS(SELECT 1 FROM mp_wallet_calls WHERE booking_id=?)`,
        endsAt, now, booking.id, booking.id),
      sql(`UPDATE mp_host_claims SET expires_at=? WHERE booking_id=? AND EXISTS(SELECT 1 FROM mp_wallet_calls WHERE booking_id=?)`,
        endsAt, booking.id, booking.id),
    ]);
    current = await byBooking(booking.id);
    need(current, "SESSION_UNAVAILABLE", "A balance, reservation or availability check changed. Refresh before retrying.");
    return callView(actor, current, now);
  }

  async function fund(actor, { cents, option }, key) {
    await authorize(actor, ["customer"]);
    need(positive(cents) && cents >= walletFunding.minimumCents && cents <= walletFunding.maximumCents &&
      (option === undefined || option === "custom" || option === selection(cents)),
      "FUNDING_LIMIT", "Choose $5 to $200 in simulated USD.", 400);
    const fundingOption = option ?? selection(cents);
    const now = clock();
    const current = await advance(await byCustomer(actor.id), { at: now });
    const active = current && current.status !== "ENDED" ? current : null;
    const lowBalance = active ? Number((await callView(actor, active, now)).lowBalance) : 0;
    await sql(`INSERT INTO mp_wallet_funding(id,customer_id,request_key,amount_cents,funding_option,state,fee_cents,created_at,booking_id,low_balance)
      SELECT ?,?,?,?,?,'PENDING',?,?,?,? WHERE EXISTS(SELECT 1 FROM mp_users WHERE id=? AND status='ACTIVE')
      ON CONFLICT(customer_id,request_key) DO NOTHING`,
      crypto.randomUUID(), actor.id, key, cents, fundingOption, estimateFundingFee(cents, feePolicy), now,
      active?.booking_id ?? null, lowBalance, actor.id).run();
    const intent = await first("SELECT * FROM mp_wallet_funding WHERE customer_id=? AND request_key=?", actor.id, key);
    need(intent, "ACCOUNT_UNAVAILABLE", "This simulated wallet is unavailable.", 403);
    need(intent.amount_cents === cents && intent.funding_option === fundingOption, "KEY_REUSED", "This funding request was used for a different amount.");
    if (intent.state === "PENDING") return confirmFunding(intent.id, await fundingOutcome(intent));
    return { status: intent.state, fundingId: intent.id, simulated: true };
  }

  // The provider fixture chooses outcomes. The browser cannot submit a settlement status.
  async function confirmFunding(id, outcome, now = clock()) {
    need(["CONFIRMED", "FAILED", "PENDING"].includes(outcome), "VALIDATION", "Unsupported simulated funding outcome.");
    const intent = await first("SELECT * FROM mp_wallet_funding WHERE id=?", id);
    need(intent, "NOT_FOUND", "Funding confirmation was not found.", 404);
    if (intent.state !== "PENDING" || outcome === "PENDING")
      return { status: intent.state, fundingId: id, simulated: true };
    if (outcome === "CONFIRMED") await advance(await byCustomer(intent.customer_id), { at: now });
    const credit = storeLedger({
      customer: intent.customer_id, actor: intent.customer_id, key: "system:fund:" + id, booking: intent.booking_id,
      kind: "FUNDING", amount: intent.amount_cents, delta: intent.amount_cents, fee: intent.fee_cents,
      option: intent.funding_option, reference: id, now,
    }, "WHERE EXISTS(SELECT 1 FROM mp_wallet_funding WHERE id=? AND state='PENDING')", [id]);
    await db.batch([
      ...(outcome === "CONFIRMED" ? [credit] : []),
      sql("UPDATE mp_wallet_funding SET state=?,confirmed_at=? WHERE id=? AND state='PENDING'", outcome, now, id),
    ]);
    const updated = await first("SELECT state FROM mp_wallet_funding WHERE id=?", id);
    return { status: updated.state, fundingId: id, simulated: true };
  }

  async function tip(actor, current, cents, key) {
    await authorize(actor, ["customer"]);
    need(current?.customer_id === actor.id && current.status === "ENDED" && current.charge_cents > 0,
      "TIP_UNAVAILABLE", "An ended paid conversation is required to tip.");
    need(positive(cents) && cents <= walletFunding.maximumCents, "VALIDATION", "Choose a permitted simulated tip.", 400);
    await advance(await byCustomer(actor.id));
    await storeLedger({
      customer: actor.id, actor: actor.id, booking: current.booking_id, key, kind: "TIP",
      amount: cents, delta: -cents, tip: cents, now: clock(),
    }, `WHERE NOT EXISTS(SELECT 1 FROM mp_wallet_calls WHERE customer_id=? AND ${activeCall})
        AND EXISTS(SELECT 1 FROM mp_users WHERE id=? AND status='ACTIVE')
        AND COALESCE((SELECT SUM(wallet_delta_cents) FROM mp_wallet_ledger WHERE customer_id=?),0)>=?
        AND NOT EXISTS(SELECT 1 FROM mp_wallet_guarantees WHERE booking_id=?)
        AND COALESCE((SELECT SUM(amount_cents) FROM mp_wallet_ledger WHERE booking_id=? AND kind='SERVICE_REFUND'),0)<?`,
    [actor.id, actor.id, actor.id, cents, current.booking_id, current.booking_id, current.charge_cents]).run();
    const row = await ledgerKey(actor.id, key);
    need(row, "TIP_UNAVAILABLE", "The wallet is in use, already tipped, or has insufficient available funds.", 409);
    need(row.kind === "TIP" && row.booking_id === current.booking_id && row.amount_cents === cents,
      "KEY_REUSED", "This request key was used for a different wallet action.");
    return callView(actor, current);
  }

  async function refundWallet(actor, { cents }, key) {
    await authorize(actor, ["customer"]);
    need(positive(cents), "VALIDATION", "Choose an amount of unused simulated funds to return.", 400);
    await advance(await byCustomer(actor.id));
    await storeLedger({
      customer: actor.id, actor: actor.id, key, kind: "WALLET_REFUND", amount: cents,
      delta: -cents, reason: "Return unused simulated wallet funds", now: clock(),
    }, `WHERE NOT EXISTS(SELECT 1 FROM mp_wallet_calls WHERE customer_id=? AND ${activeCall})
      AND COALESCE((SELECT SUM(wallet_delta_cents) FROM mp_wallet_ledger WHERE customer_id=?),0)>=?`,
    [actor.id, actor.id, cents]).run();
    const row = await ledgerKey(actor.id, key);
    need(row, "INSUFFICIENT_FUNDS", "The wallet is in use or has insufficient available funds.", 409);
    need(row.kind === "WALLET_REFUND" && row.amount_cents === cents,
      "KEY_REUSED", "This request key was used for a different wallet action.");
    return walletView(actor);
  }

  async function serviceRefund(actor, payload, key, kind = "SERVICE_REFUND") {
    await authorize(actor, ["finance", "admin"], true);
    const current = await byBooking(payload.bookingId);
    const reason = text(payload.reason, 500).trim();
    const cents = payload.cents;
    need(current?.status === "ENDED" && positive(cents) && reason.length >= 10,
      "VALIDATION", "Choose an ended conversation, a refund amount and a reason.", 400);
    const existing = () => ledgerKey(actor.id, key);
    const verify = (row) => {
      need(row.kind === kind && row.booking_id === current.booking_id &&
        row.amount_cents === cents && row.reason === reason, "KEY_REUSED", "This request key was used for a different wallet action.");
      return { refundedCents: cents, simulated: true };
    };
    const before = await existing();
    if (before) return verify(before);
    await advance(await byCustomer(current.customer_id));
    const sum = "COALESCE((SELECT SUM(amount_cents) FROM mp_wallet_ledger WHERE kind=? AND booking_id=?),0)";
    const principal = kind === "SERVICE_REFUND" ? current.charge_cents :
      (await first("SELECT amount_cents FROM mp_wallet_ledger WHERE kind='TIP' AND booking_id=?", current.booking_id))?.amount_cents ?? 0;
    for (let n = 0; n < 8; n++) {
      const replay = await existing();
      if (replay) return verify(replay);
      const prior = (await first("SELECT " + sum + " AS cents", kind, current.booking_id)).cents;
      need(cents <= principal - prior, "REFUND_LIMIT", "The refund exceeds the remaining simulated principal.");
      const a = allocationFor(principal - prior, current.host_share_bps);
      const b = allocationFor(principal - prior - cents, current.host_share_bps);
      const usage = kind === "SERVICE_REFUND";
      await storeLedger({
        customer: current.customer_id, actor: actor.id, booking: current.booking_id, key, kind,
        amount: cents, delta: cents, host: usage ? b.hostCents - a.hostCents : 0,
        platform: usage ? b.platformCents - a.platformCents : 0, tip: usage ? 0 : -cents,
        reason, now: clock(),
      }, "WHERE " + sum + "=?", [kind, current.booking_id, prior]).run();
      const row = await existing();
      if (row) return verify(row);
    }
    need(false, "CONCURRENT_UPDATE", "The refund amount changed. Try again.", 409);
  }

  async function satisfactionRefund(actor, { bookingId }, key) {
    await authorize(actor, ["customer"]);
    const current = await byBooking(bookingId);
    need(current?.customer_id === actor.id, "NOT_FOUND", "Simulated conversation was not found.", 404);
    const keyClaim = await first("SELECT booking_id FROM mp_wallet_guarantees WHERE customer_id=? AND request_key=?", actor.id, key);
    need(!keyClaim || keyClaim.booking_id === current.booking_id,
      "KEY_REUSED", "This request key belongs to another refund claim.");
    need(!await ledgerKey(actor.id, key) && !await first(
      "SELECT 1 FROM mp_wallet_funding WHERE customer_id=? AND request_key=?", actor.id, key,
    ), "KEY_REUSED", "This request key belongs to another wallet action.");
    const projection = (claim) => ({ simulated: true, status: "REFUNDED", claimId: claim.id,
      bookingId: claim.booking_id, requestedAt: claim.requested_at, deadlineAt: claim.deadline_at,
      baseRefundCents: claim.base_cents, tipRefundCents: claim.tip_cents });
    const existing = await first("SELECT * FROM mp_wallet_guarantees WHERE booking_id=?", current.booking_id);
    if (existing) return projection(existing);
    const now = clock();
    const deadline = satisfactionRefundDeadline(current.cursor_at);
    need(current.status === "ENDED" && deadline !== null && Number.isSafeInteger(now) &&
      now >= current.cursor_at && now <= deadline,
      "GUARANTEE_UNAVAILABLE", "The conversation must have ended and the request must be within seven calendar days.");
    // Settle any other active call before adding funds, just as for a top-up.
    await advance(await byCustomer(actor.id), { at: now });
    await sql(
      `INSERT INTO mp_wallet_guarantees(id,booking_id,customer_id,request_key,requested_at,deadline_at,base_cents,tip_cents)
       SELECT ?,c.booking_id,c.customer_id,?,?,?,
        c.charge_cents-COALESCE((SELECT SUM(amount_cents) FROM mp_wallet_ledger WHERE booking_id=c.booking_id AND kind='SERVICE_REFUND'),0),
        COALESCE((SELECT SUM(tip_cents) FROM mp_wallet_ledger WHERE booking_id=c.booking_id),0)
       FROM mp_wallet_calls c WHERE c.booking_id=? AND c.customer_id=? AND c.status='ENDED'
        AND EXISTS(SELECT 1 FROM mp_users WHERE id=c.customer_id AND status='ACTIVE')
        AND c.charge_cents+COALESCE((SELECT SUM(tip_cents-CASE WHEN kind='SERVICE_REFUND' THEN amount_cents ELSE 0 END)
          FROM mp_wallet_ledger WHERE booking_id=c.booking_id),0)>0
       ON CONFLICT DO NOTHING`,
      crypto.randomUUID(), key, now, deadline, current.booking_id, actor.id,
    ).run();
    const claim = await first("SELECT * FROM mp_wallet_guarantees WHERE booking_id=?", current.booking_id);
    if (claim) return projection(claim);
    need(!await first("SELECT 1 FROM mp_wallet_guarantees WHERE customer_id=? AND request_key=?", actor.id, key),
      "KEY_REUSED", "This request key belongs to another refund claim.");
    need(false, "NOTHING_TO_REFUND", "This session has no remaining simulated charge or tip to refund.");
  }

  async function reverseFunding(actor, { fundingId, reason: inputReason }, key) {
    await authorize(actor, ["finance", "admin"], true);
    const id = text(fundingId, 128);
    const reason = text(inputReason, 500).trim();
    const intent = await first("SELECT * FROM mp_wallet_funding WHERE id=? AND state='CONFIRMED'", id);
    need(intent && reason.length >= 10, "VALIDATION", "Choose confirmed funding and record a reason.", 400);
    await advance(await byCustomer(intent.customer_id));
    await storeLedger({
      customer: intent.customer_id, actor: actor.id, key, kind: "FUNDING_REVERSAL",
      amount: intent.amount_cents, delta: -intent.amount_cents, reference: id, reason, now: clock(),
    }, `WHERE NOT EXISTS(SELECT 1 FROM mp_wallet_calls WHERE customer_id=? AND ${activeCall})
        AND COALESCE((SELECT SUM(wallet_delta_cents) FROM mp_wallet_ledger WHERE customer_id=?),0)>=?`,
    [intent.customer_id, intent.customer_id, intent.amount_cents]).run();
    const entry = await ledgerKey(actor.id, key);
    need(entry, "REFUND_REVIEW_REQUIRED", "This deposit is already reversed or has insufficient unused funds for reversal.", 409);
    need(entry.kind === "FUNDING_REVERSAL" && entry.reference_id === id && entry.reason === reason,
      "KEY_REUSED", "This request key was used for a different wallet action.");
    return { reversedCents: entry.amount_cents, simulated: true };
  }

  async function walletView(actor) {
    await authorize(actor, ["customer"]);
    const call = await advance(await byCustomer(actor.id));
    const reserved = !!call && call.status !== "ENDED";
    const cents = await balance(actor.id);
    const history = await all(
      `SELECT id,booking_id bookingId,reference_id referenceId,kind,amount_cents amountCents,wallet_delta_cents walletDeltaCents,created_at createdAt
       FROM mp_wallet_ledger WHERE customer_id=? ORDER BY created_at DESC,id DESC LIMIT 80`, actor.id,
    );
    return { simulated: true, currency: "USD", availableCents: reserved ? 0 : cents,
      reservedCents: reserved ? cents : 0, history, funding: walletFunding, activeBookingId: reserved ? call.booking_id : null };
  }

  async function finance(actor) {
    await authorize(actor, ["finance", "admin"], true);
    const totals = await first(`SELECT
       COALESCE(SUM(CASE WHEN kind='FUNDING' THEN amount_cents ELSE 0 END),0) depositsCents,
       COUNT(CASE WHEN kind='FUNDING' THEN 1 END) depositCount,
       COALESCE(SUM(CASE WHEN kind='USAGE' THEN amount_cents WHEN kind='SERVICE_REFUND' THEN -amount_cents ELSE 0 END),0) conversationCents,
       COALESCE(SUM(CASE WHEN kind IN ('USAGE','TIP') THEN amount_cents WHEN kind IN ('SERVICE_REFUND','TIP_REFUND') THEN -amount_cents ELSE 0 END),0) consumedCents,
       COALESCE(SUM(host_cents),0) hostCents,
       COALESCE(SUM(platform_cents),0) platformCents,
       COALESCE(SUM(tip_cents),0) tipsCents,COALESCE(SUM(fee_cents),0) feesCents,
       COALESCE(SUM(CASE WHEN kind IN ('WALLET_REFUND','SERVICE_REFUND','TIP_REFUND','FUNDING_REVERSAL') THEN amount_cents ELSE 0 END),0) refundsCents,
       COALESCE(SUM(CASE WHEN kind='WALLET_REFUND' THEN amount_cents ELSE 0 END),0) walletReturnsCents,
       COALESCE(SUM(CASE WHEN kind='SERVICE_REFUND' THEN amount_cents ELSE 0 END),0) serviceCreditsCents,
       COALESCE(SUM(CASE WHEN kind='TIP_REFUND' THEN amount_cents ELSE 0 END),0) tipCreditsCents,
       COALESCE(SUM(CASE WHEN kind='FUNDING_REVERSAL' THEN amount_cents ELSE 0 END),0) fundingReversalsCents,
       COALESCE(SUM(wallet_delta_cents),0) outstandingCents,
       COALESCE(SUM(CASE WHEN EXISTS(SELECT 1 FROM mp_wallet_calls w WHERE w.customer_id=l.customer_id AND w.status<>'ENDED')
          THEN wallet_delta_cents ELSE 0 END),0) reservedCents
       FROM mp_wallet_ledger l`);
    const fundingByOption = await all(`SELECT funding_option AS option,COUNT(*) AS count,
      SUM(amount_cents) AS amountCents,SUM(fee_cents) AS feeCents
      FROM mp_wallet_ledger WHERE kind='FUNDING' GROUP BY funding_option ORDER BY funding_option`);
    const fundingActivity = await first(`SELECT COUNT(*) attempts,
       COUNT(CASE WHEN state='PENDING' THEN 1 END) pending,
       COUNT(CASE WHEN state='FAILED' THEN 1 END) failed,
       COUNT(CASE WHEN state='PENDING' AND created_at<? THEN 1 END) stalePending,
       COUNT(CASE WHEN state='CONFIRMED' AND booking_id IS NOT NULL THEN 1 END) confirmedTopups,
       COUNT(CASE WHEN state='CONFIRMED' AND low_balance=1 THEN 1 END) lowBalanceTopups
       FROM mp_wallet_funding`, clock() - 30 * 60_000);
    const delivery = await first(`SELECT COUNT(CASE WHEN status='RUNNING' OR usage_ms>0 THEN 1 END) started,
       COUNT(CASE WHEN status='ENDED' THEN 1 END) ended,
       COUNT(CASE WHEN status='ENDED' AND usage_ms>0 THEN 1 END) delivered,
       COALESCE(SUM(CASE WHEN status='ENDED' THEN usage_ms ELSE 0 END),0) deliveredMs,
       (SELECT COUNT(*) FROM (SELECT customer_id FROM mp_wallet_calls
         WHERE status='ENDED' AND usage_ms>0 GROUP BY customer_id HAVING COUNT(*)>1)) returningCustomers,
       (SELECT COUNT(*) FROM mp_wallet_tip_choices c
        WHERE NOT EXISTS(SELECT 1 FROM mp_wallet_ledger l WHERE l.booking_id=c.booking_id AND kind='TIP')) tipDeclines,
       (SELECT COUNT(*) FROM mp_wallet_ledger WHERE kind='TIP') tipsSelected FROM mp_wallet_calls`);
    const { guestMs, modeledOverlapMs } = await first(`WITH intervals AS (
      SELECT w.usage_ms,MAX(0,MIN(
        COALESCE(g.left_at,w.cursor_at),w.cursor_at,w.ends_at,w.idle_deadline)-g.admitted_at) guest_time
      FROM mp_wallet_guest_presence g JOIN mp_wallet_calls w ON w.booking_id=g.booking_id WHERE w.status='ENDED'
      ) SELECT COALESCE(SUM(guest_time),0) guestMs,COALESCE(SUM(MIN(usage_ms,guest_time)),0) modeledOverlapMs FROM intervals`);
    // Two simulated participants generate the metered overlap; modeled guest occupancy adds just one participant.
    const mediaEstimate = estimateWalletContribution({
      grossCommissionCents: totals.platformCents,
      twoParticipantMs: delivery.deliveredMs - modeledOverlapMs,
      threeParticipantMs: modeledOverlapMs,
      mediaMicrosPerParticipantMinute,
    }, feePolicy);
    const funnel = await all(`SELECT name,COUNT(*) count FROM mp_analytics_events
      WHERE name GLOB 'wallet_*' GROUP BY name ORDER BY name`);
    return { simulated: true, currency: "USD", totals, fundingByOption,
      fundingActivity, delivery, funnel, averageDepositCents: totals.depositCount ? Math.round(totals.depositsCents / totals.depositCount) : null,
      mediaEstimate: { twoParticipantMs: delivery.deliveredMs - modeledOverlapMs,
        threeParticipantMs: modeledOverlapMs, simulatedGuestOccupancyMs: guestMs,
        modeledCostCents: mediaEstimate.expenses.mediaCents, actualCostCents: 0 },
      contributionAfterProcessingCents: totals.platformCents - totals.feesCents,
      fundingPatterns: compareFundingPatterns(undefined, feePolicy) };
  }

  async function expire({ actorId, bookingId } = {}) {
    const now = clock();
    const due = await all(`SELECT * FROM mp_wallet_calls WHERE ${activeCall}
      AND (? IS NULL OR booking_id=?) AND (? IS NULL OR customer_id=? OR host_id=?)
      AND (? IS NOT NULL OR ? IS NOT NULL OR ends_at<=? OR idle_deadline<=? OR
       NOT EXISTS(SELECT 1 ${participantPermission} AND b.id=mp_wallet_calls.booking_id
         AND cert.status='APPROVED' AND cert.expires_at>?))
      ORDER BY ends_at LIMIT 100`,
      bookingId ?? null, bookingId ?? null, actorId ?? null, actorId ?? null, actorId ?? null,
      actorId ?? null, bookingId ?? null, now, now, now);
    for (const row of due) await advance(row, { at: now });
  }

  async function read(actor, resource, id) {
    if (resource === "wallet") return walletView(actor);
    if (resource === "wallet-finance") return finance(actor);
    await authorize(actor);
    const current = await byBooking(id);
    if (!current) {
      const booking = await first(`SELECT id FROM mp_bookings WHERE id=? AND (customer_id=? OR host_id=?)
        AND json_extract(quote,'$.model')='metered-wallet'`, text(id, 128), actor.id, actor.id);
      need(booking, "NOT_FOUND", "Simulated conversation was not found.", 404);
      return null;
    }
    need(sessionOwner(current, actor), "NOT_FOUND", "Simulated conversation was not found.", 404);
    return callView(actor, await advance(current));
  }

  async function act(actor, action, payload, key) {
    need(keyUsable(key), "IDEMPOTENCY_REQUIRED", "Choose a valid wallet request key.", 400);
    if (action === "wallet-refund-guarantee") return satisfactionRefund(actor, payload, key);
    need(!await first("SELECT 1 FROM mp_wallet_guarantees WHERE customer_id=? AND request_key=?", actor?.id || "", key),
      "KEY_REUSED", "This request key belongs to a refund claim.");
    if (action === "wallet-fund") return fund(actor, payload, key);
    if (action === "wallet-start") return start(actor, payload.bookingId);
    if (action === "wallet-close-refund") return refundWallet(actor, payload, key);
    if (action === "wallet-service-refund") return serviceRefund(actor, payload, key);
    if (action === "wallet-tip-refund") return serviceRefund(actor, payload, key, "TIP_REFUND");
    if (action === "wallet-funding-reversal") return reverseFunding(actor, payload, key);
    await authorize(actor);
    const current = await byBooking(payload.bookingId);
    need(sessionOwner(current, actor), "NOT_FOUND", "Simulated conversation was not found.", 404);
    if (action === "wallet-tip") return tip(actor, current, payload.cents, key);
    if (action === "wallet-no-tip") {
      need(current.customer_id === actor.id && current.status === "ENDED", "TIP_UNAVAILABLE", "An ended conversation is required.");
      await sql("INSERT OR IGNORE INTO mp_wallet_tip_choices VALUES(?,?)", current.booking_id, clock()).run();
      return callView(actor, current);
    }
    if (action === "wallet-end") return callView(actor, await advance(current, { reason: "USER_ENDED" }));
    need(action === "wallet-presence" && typeof payload.connected === "boolean", "VALIDATION", "Choose a valid simulated connection state.", 400);
    const side = current.customer_id === actor.id ? "customer" : "host";
    return callView(actor, await advance(current, { side, connected: payload.connected }));
  }

  async function endForSafety(bookingId) {
    const call = await byBooking(bookingId);
    if (call) await advance(call, { reason: "SAFETY", at: call.cursor_at });
    return !!call;
  }

  return { act, read, expire, confirmFunding, endForSafety };
}

export const walletReads = new Set(["wallet", "wallet-call", "wallet-finance"]);
export const walletActions = new Set([
  "wallet-fund", "wallet-start", "wallet-presence", "wallet-end", "wallet-tip",
  "wallet-no-tip", "wallet-close-refund", "wallet-service-refund", "wallet-tip-refund", "wallet-funding-reversal",
  "wallet-refund-guarantee",
]);
