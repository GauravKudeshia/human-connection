import assert from "node:assert/strict";
import test from "node:test";
import { createPrivacy } from "../lib/marketplace/privacy.mjs";
import { affordableUsageMs, usageCharge, walletQuoteFor } from "../lib/marketplace/pricing.mjs";
import { createWallet } from "../lib/marketplace/wallet.mjs";
import { marketplaceFixture } from "./marketplace-fixture.mjs";

async function fixture(t, { initialRateCents = 29, fundingOutcome } = {}) {
  let now = 1_800_000_000_000;
  let rateCents = initialRateCents;
  const clock = () => now;
  const f = await marketplaceFixture({ clock, quoteFor: (input) => walletQuoteFor(input, { rateCents }) });
  t.after(() => f.db.close());
  const wallet = createWallet(f.db, { authorize: f.service.authorize, clock, fundingOutcome });
  const [host] = f.hosts;
  const act = (actor, action, payload = {}, key = crypto.randomUUID()) => wallet.act(actor, action, payload, key);
  const fund = (cents, key, payload = {}) => act(f.customer, "wallet-fund", { cents, ...payload }, key);
  const view = () => wallet.read(f.customer, "wallet");
  const finance = () => wallet.read(f.admin, "wallet-finance");
  const call = (bookingId, actor = f.customer) => wallet.read(actor, "wallet-call", bookingId);
  const presence = (actor, bookingId, connected = true) => act(actor, "wallet-presence", { bookingId, connected });
  async function connect(bookingId) {
    await presence(f.customer, bookingId);
    return presence(host, bookingId);
  }
  async function advanceConnected(bookingId, milliseconds) {
    let elapsed = 0;
    while (elapsed < milliseconds) {
      const slice = Math.min(milliseconds - elapsed, 10_000);
      now += slice;
      elapsed += slice;
      await connect(bookingId);
    }
    return call(bookingId);
  }
  async function accept(duration = 30, selectedHost = host) {
    const { booking } = await f.act(f.customer, "reserve", { ...f.choice, duration, hostId: selectedHost.id });
    await f.act(selectedHost, "accept", { bookingId: booking.id });
    return booking.id;
  }
  function start(bookingId) {
    return act(f.customer, "wallet-start", { bookingId });
  }
  function end(bookingId, actor = f.customer, key) {
    return act(actor, "wallet-end", { bookingId }, key);
  }
  function certify(status, expiresAfterMs) {
    return f.act(f.reviewer, "certify", {
      hostId: host.id, experience: f.choice.experience, status,
      rubric: "Simulator review", expiresAt: now + expiresAfterMs,
    });
  }
  return { ...f, host, wallet, act, fund, view, finance, call, presence, connect, advanceConnected,
    accept, start, end, certify, tick: (ms) => { now += ms; }, changeRate: (cents) => { rateCents = cents; } };
}

test("$5, $10, $20 and custom funding credit principal once and record one fee per deposit", async (t) => {
  const f = await fixture(t);
  const attempts = await Promise.all([f.fund(500, "first-five"), f.fund(500, "first-five")]);
  assert.equal(attempts[0].status, "CONFIRMED");
  assert.deepEqual(attempts[0], attempts[1]);
  await f.wallet.confirmFunding(attempts[0].fundingId, "CONFIRMED");
  await f.fund(500, "second-five");
  await f.fund(1000, "ten");
  await f.fund(2000, "twenty");
  await f.fund(776, "custom");
  await assert.rejects(f.fund(800, "custom"), { code: "KEY_REUSED" });
  await assert.rejects(f.fund(499, "below-minimum"), { code: "FUNDING_LIMIT" });
  await assert.rejects(f.fund(20_001, "above-maximum"), { code: "FUNDING_LIMIT" });
  await assert.rejects(f.fund(500, "system:spoof"), { code: "IDEMPOTENCY_REQUIRED" });
  const view = await f.view();
  assert.equal(view.availableCents, 4776);
  assert.equal(view.history.length, 5);
  assert.ok(view.history.every((entry) => entry.kind === "FUNDING"));
  const { totals, fundingByOption } = await f.finance();
  assert.equal(totals.depositCount, 5);
  assert.equal(totals.depositsCents, 4776);
  assert.equal(totals.feesCents, 290);
  assert.equal(totals.outstandingCents, 4776);
  assert.equal(totals.conversationCents, 0);
  assert.equal(totals.platformCents, 0);
  assert.equal(totals.hostCents, 0);
  assert.deepEqual(fundingByOption.map(({ option, count }) => [option, count]), [["10", 1], ["20", 1], ["5", 2], ["custom", 1]]);
});

test("pending and failed funding never credit funds, and only a new attempt recovers a failure", async (t) => {
  const f = await fixture(t, { fundingOutcome: () => "PENDING" });
  const failed = await f.fund(500, "decline", { status: "CONFIRMED" });
  assert.equal(failed.status, "PENDING");
  assert.equal((await f.view()).availableCents, 0);
  assert.equal((await f.wallet.confirmFunding(failed.fundingId, "FAILED")).status, "FAILED");
  assert.equal((await f.wallet.confirmFunding(failed.fundingId, "CONFIRMED")).status, "FAILED");
  assert.equal((await f.fund(500, "decline")).status, "FAILED");
  const recovery = await f.fund(500, "manual-retry");
  await f.wallet.confirmFunding(recovery.fundingId, "CONFIRMED");
  assert.equal((await f.view()).availableCents, 500);
  assert.equal((await f.finance()).totals.feesCents, 45);
});

test("wallet authorization reserves funds while waiting and bills cumulative shared simulator presence", async (t) => {
  const f = await fixture(t);
  const bookingId = await f.accept();
  await assert.rejects(f.start(bookingId), { code: "INSUFFICIENT_FUNDS" });
  await f.fund(1000);
  const waiting = await f.start(bookingId);
  assert.equal(waiting.status, "READY");
  assert.equal(waiting.reservedCents, 1000);
  assert.equal(waiting.availableCents, 0);
  await f.presence(f.customer, bookingId);
  f.tick(5000);
  assert.equal((await f.call(bookingId)).chargeCents, 0);
  await f.presence(f.host, bookingId);
  const second = await f.advanceConnected(bookingId, 1000);
  assert.equal(second.usageMs, 1000);
  assert.equal(second.chargeCents, 0);
  assert.equal((await f.advanceConnected(bookingId, 35)).chargeCents, 1);
  assert.equal((await f.advanceConnected(bookingId, 58_965)).chargeCents, 29);
  assert.equal((await f.advanceConnected(bookingId, 19 * 60_000)).chargeCents, 580);
  const finished = await f.end(bookingId, f.customer, "retry-end");
  assert.deepEqual(await f.end(bookingId, f.customer, "retry-end"), finished);
  assert.equal(finished.usageMs, 1_200_000);
  assert.equal(finished.availableCents, 420);
  assert.equal(finished.reservedCents, 0);
  const { totals } = await f.finance();
  assert.equal(totals.conversationCents, 580);
  assert.equal(totals.hostCents, 464);
  assert.equal(totals.platformCents, 116);
  assert.equal(totals.feesCents, 59);
  assert.equal(totals.outstandingCents, 420);
  assert.equal(totals.reservedCents, 0);
  const journal = f.db.sqlite.prepare("SELECT amount_cents FROM mp_wallet_ledger WHERE kind='USAGE' ORDER BY created_at").all();
  assert.equal(journal[0].amount_cents, 1);
  assert.equal(journal.reduce((cents, row) => cents + row.amount_cents, 0), 580);
});

test("successful in-call top-up preserves the call while a late one only credits the wallet", async (t) => {
  const f = await fixture(t, { initialRateCents: 10_000, fundingOutcome: () => "PENDING" });
  const deposit = await f.fund(500, "first");
  await f.wallet.confirmFunding(deposit.fundingId, "CONFIRMED");
  const bookingId = await f.accept();
  await f.start(bookingId);
  await f.connect(bookingId);
  await f.advanceConnected(bookingId, 2000);
  assert.equal((await f.call(bookingId)).lowBalance, true);
  const topUp = await f.fund(1000, "top-up");
  assert.equal(topUp.status, "PENDING");
  assert.equal((await f.call(bookingId)).reservedCents, 167);
  await f.wallet.confirmFunding(topUp.fundingId, "CONFIRMED");
  assert.equal((await f.call(bookingId)).reservedCents, 1167);
  assert.equal((await f.advanceConnected(bookingId, 2000)).status, "RUNNING");
  const late = await f.fund(500, "late-top-up");
  f.tick(10_000);
  await f.wallet.confirmFunding(late.fundingId, "CONFIRMED");
  const finished = await f.call(bookingId);
  assert.equal(finished.status, "ENDED");
  assert.equal(finished.reason, "BALANCE_EXHAUSTED");
  assert.equal(finished.chargeCents, 1500);
  assert.equal(finished.usageMs, affordableUsageMs(10_000, 1500));
  assert.equal(finished.availableCents, 500);
  assert.equal((await f.connect(bookingId)).status, "ENDED");
  assert.equal((await f.finance()).totals.feesCents, 149);
});

test("connection leases pause metering and recent reconnection resumes only shared time", async (t) => {
  const f = await fixture(t);
  await f.fund(1000);
  const bookingId = await f.accept();
  await f.start(bookingId);
  await f.connect(bookingId);
  f.tick(5000);
  await f.presence(f.host, bookingId, false);
  f.tick(10_000);
  assert.equal((await f.call(bookingId)).usageMs, 5000);
  await f.connect(bookingId);
  f.tick(35_000);
  const pastLease = await f.call(bookingId);
  assert.equal(pastLease.usageMs, 20_000);
  assert.equal(pastLease.connected, false);
  assert.equal(pastLease.otherConnected, false);
  f.tick(30_000);
  await f.wallet.expire();
  const finished = await f.call(bookingId);
  assert.equal(finished.status, "ENDED");
  assert.equal(finished.reason, "CONNECTION_EXPIRED");
  assert.equal(finished.usageMs, 20_000);
  assert.equal(finished.chargeCents, 10);
  assert.equal((await f.presence(f.customer, bookingId)).status, "ENDED");
});

test("an in-flight funding attempt uses the confirmation time for the balance cutoff", async (t) => {
  const providerReached = Promise.withResolvers();
  const providerDecision = Promise.withResolvers();
  const f = await fixture(t, {
    initialRateCents: 10_000,
    fundingOutcome: (intent) => {
      if (intent.request_key !== "slow-top-up") return "CONFIRMED";
      providerReached.resolve();
      return providerDecision.promise;
    },
  });
  await f.fund(500);
  const bookingId = await f.accept();
  await f.start(bookingId);
  await f.connect(bookingId);
  const pending = f.fund(500, "slow-top-up");
  await providerReached.promise;
  f.tick(5000);
  providerDecision.resolve("CONFIRMED");
  assert.equal((await pending).status, "CONFIRMED");
  const finished = await f.call(bookingId);
  assert.equal(finished.status, "ENDED");
  assert.equal(finished.reason, "BALANCE_EXHAUSTED");
  assert.equal(finished.chargeCents, 500);
  assert.equal(finished.availableCents, 500);
});

test("a wallet call honors the accepted rate and ends at the host availability boundary", async (t) => {
  const f = await fixture(t, { initialRateCents: 40 });
  const bookingId = await f.accept(15);
  f.changeRate(99);
  await f.fund(2000);
  assert.equal((await f.start(bookingId)).rateCents, 40);
  await f.connect(bookingId);
  const ended = await f.advanceConnected(bookingId, 15 * 60_000);
  assert.equal(ended.status, "ENDED");
  assert.equal(ended.reason, "AVAILABILITY_ENDED");
  assert.equal(ended.chargeCents, 600);
  assert.equal(ended.usageMs, 15 * 60_000);
  const { totals } = await f.finance();
  assert.equal(totals.hostCents, 480);
  assert.equal(totals.platformCents, 120);
  assert.equal(usageCharge(29, 3_600_000), 1740);
});

test("revoking the host certification blocks future starts and ends active usage at review time", async (t) => {
  const f = await fixture(t);
  await f.fund(1000);
  const bookingId = await f.accept();
  await f.start(bookingId);
  await f.connect(bookingId);
  f.tick(10_000);
  await f.certify("REVOKED", 60_000);
  f.tick(5000);
  await f.wallet.expire();
  const stored = f.db.sqlite.prepare("SELECT status FROM mp_bookings WHERE id=?").get(bookingId);
  assert.equal(stored.status, "SAFETY_ENDED");
  const stopped = await f.call(bookingId);
  assert.equal(stopped.status, "ENDED");
  assert.equal(stopped.reason, "SAFETY");
  assert.equal(stopped.usageMs, 10_000);
  assert.equal(stopped.chargeCents, 5);
  await f.certify("APPROVED", 86_400_000);
  const reservedBeforeRevocation = await f.accept();
  await f.certify("REVOKED", 60_000);
  await assert.rejects(f.start(reservedBeforeRevocation), { code: "NOT_FOUND" });
  assert.equal((await f.view()).availableCents, 995);
});

test("a shortened certification expiry caps billable overlap even when the next poll arrives late", async (t) => {
  const f = await fixture(t);
  await f.fund(1000);
  const bookingId = await f.accept();
  await f.start(bookingId);
  await f.connect(bookingId);
  f.tick(5000);
  await f.certify("APPROVED", 6000);
  f.tick(15_000);
  const stopped = await f.call(bookingId);
  assert.equal(stopped.status, "ENDED");
  assert.equal(stopped.reason, "AVAILABILITY_ENDED");
  assert.equal(stopped.usageMs, 11_000);
  assert.equal(stopped.chargeCents, 5);
});

test("tips, partial service refunds and unused funds reconcile with immutable ledger history", async (t) => {
  const f = await fixture(t, { initialRateCents: 99 });
  const bookingId = await f.accept();
  await f.fund(1000);
  await f.start(bookingId);
  await f.connect(bookingId);
  await f.advanceConnected(bookingId, 60_000);
  assert.equal((await f.end(bookingId)).chargeCents, 99);
  const refund = { bookingId, cents: 17, reason: "Simulated service disruption" };
  await assert.rejects(f.act(f.customer, "wallet-service-refund", refund), { code: "FORBIDDEN" });
  const financeWithoutMfa = await f.user("finance-no-mfa", ["finance"]);
  await assert.rejects(f.act(financeWithoutMfa, "wallet-service-refund", refund), { code: "STEP_UP_REQUIRED" });
  await assert.rejects(f.act(f.other, "wallet-tip", { bookingId, cents: 100 }), { code: "NOT_FOUND" });
  const tips = await Promise.all([
    f.act(f.customer, "wallet-tip", { bookingId, cents: 100 }, "tip"),
    f.act(f.customer, "wallet-tip", { bookingId, cents: 100 }, "tip"),
  ]);
  assert.equal(tips[0].tipCents, 100);
  assert.deepEqual(tips[1], tips[0]);
  await assert.rejects(f.act(f.customer, "wallet-tip", { bookingId, cents: 100 }, "tip-again"), { code: "TIP_UNAVAILABLE" });
  await f.act(f.admin, "wallet-service-refund", refund, "refund");
  await f.act(f.admin, "wallet-service-refund", refund, "refund");
  await f.act(f.admin, "wallet-service-refund", { ...refund, cents: 11 }, "second-refund");
  await assert.rejects(f.act(f.admin, "wallet-service-refund", { ...refund, cents: 72 }), { code: "REFUND_LIMIT" });
  await f.act(f.admin, "wallet-tip-refund", { ...refund, cents: 23 }, "tip-refund");
  await f.act(f.admin, "wallet-tip-refund", { ...refund, cents: 23 }, "tip-refund");
  await assert.rejects(f.act(f.admin, "wallet-tip-refund", { ...refund, cents: 78 }), { code: "REFUND_LIMIT" });
  await f.act(f.customer, "wallet-close-refund", { cents: 200 }, "return-unused");
  await f.act(f.customer, "wallet-close-refund", { cents: 200 }, "return-unused");
  const { totals } = await f.finance();
  assert.equal(totals.conversationCents, 71);
  assert.equal(totals.hostCents, 57);
  assert.equal(totals.platformCents, 14);
  assert.equal(totals.tipsCents, 77);
  assert.equal(totals.refundsCents, 251);
  assert.equal(totals.outstandingCents, 652);
  assert.equal(totals.feesCents, 59);
  assert.throws(() => f.db.sqlite.prepare("UPDATE mp_wallet_ledger SET fee_cents=0 WHERE kind='FUNDING'").run(), /append-only/);
  assert.throws(() => f.db.sqlite.prepare("DELETE FROM mp_wallet_ledger WHERE kind='TIP'").run(), /append-only/);
});

test("unused funds can be refunded once, concurrent spending cannot overdraw, and ownership is enforced", async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.wallet.read({ ...f.customer }, "wallet"), { code: "UNAUTHENTICATED" });
  await assert.rejects(f.wallet.read(f.customer, "wallet-finance"), { code: "FORBIDDEN" });
  await f.fund(500);
  const bookingId = await f.accept();
  await Promise.all([f.start(bookingId), f.start(bookingId)]);
  assert.equal(f.db.sqlite.prepare("SELECT COUNT(*) count FROM mp_wallet_calls").get().count, 1);
  await assert.rejects(f.act(f.customer, "wallet-close-refund", { cents: 1 }), { code: "INSUFFICIENT_FUNDS" });
  await assert.rejects(f.call(bookingId, f.other), { code: "NOT_FOUND" });
  await assert.rejects(f.presence(f.other, bookingId), { code: "NOT_FOUND" });
  assert.equal((await f.call(bookingId, f.host)).reservedCents, 0);
  await f.end(bookingId, f.host);
  const results = await Promise.allSettled([
    f.act(f.customer, "wallet-close-refund", { cents: 400 }),
    f.act(f.customer, "wallet-close-refund", { cents: 400 }),
  ]);
  assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(results.find(({ status }) => status === "rejected").reason.code, "INSUFFICIENT_FUNDS");
  assert.equal((await f.view()).availableCents, 100);
});

test("funding confirmed after account closure is returned in the ledger and is never spendable", async (t) => {
  const f = await fixture(t, { fundingOutcome: (intent) => intent.request_key === "first" ? "CONFIRMED" : "PENDING" });
  const privacy = createPrivacy(f.db, {
    authorize: f.service.authorize, clock: f.clock,
    endSession: (_actor, bookingId) => f.wallet.endForSafety(bookingId),
  });
  await f.fund(1000, "first");
  const deposit = await f.fund(500);
  const bookingId = await f.accept();
  await f.start(bookingId);
  await f.connect(bookingId);
  await f.advanceConnected(bookingId, 60_000);
  const closed = await privacy.request(f.customer, { confirm: true }, "close-account");
  assert.equal(closed.accessClosed, true);
  assert.equal((await privacy.request(f.customer, { confirm: true }, "close-account")).replayed, true);
  await f.wallet.confirmFunding(deposit.fundingId, "CONFIRMED");
  await f.wallet.confirmFunding(deposit.fundingId, "CONFIRMED");
  await assert.rejects(f.view(), { code: "ACCOUNT_UNAVAILABLE" });
  assert.equal((await f.call(bookingId, f.host)).status, "ENDED");
  const { totals } = await f.finance();
  assert.equal(totals.depositCount, 2);
  assert.equal(totals.refundsCents, 1471);
  assert.equal(totals.outstandingCents, 0);
  assert.equal(totals.conversationCents, 29);
});

test("duplicate-deposit and chargeback reversals require unused funds and preserve the original payment", async (t) => {
  const f = await fixture(t);
  const first = await f.fund(500);
  const second = await f.fund(500);
  const dispute = { fundingId: first.fundingId, reason: "Simulated duplicate deposit" };
  await assert.rejects(f.act(f.customer, "wallet-funding-reversal", dispute), { code: "FORBIDDEN" });
  const firstReversal = await f.act(f.admin, "wallet-funding-reversal", dispute, "reversal");
  assert.equal(firstReversal.reversedCents, 500);
  assert.deepEqual(await f.act(f.admin, "wallet-funding-reversal", dispute, "reversal"), firstReversal);
  await assert.rejects(f.act(f.admin, "wallet-funding-reversal", dispute), { code: "REFUND_REVIEW_REQUIRED" });
  const bookingId = await f.accept();
  await f.start(bookingId);
  await f.connect(bookingId);
  await f.advanceConnected(bookingId, 60_000);
  await f.end(bookingId);
  await assert.rejects(f.act(f.admin, "wallet-funding-reversal", {
    fundingId: second.fundingId, reason: "Simulated card chargeback",
  }), { code: "REFUND_REVIEW_REQUIRED" });
  assert.equal((await f.view()).availableCents, 471);
  const { totals } = await f.finance();
  assert.equal(totals.depositCount, 2);
  assert.equal(totals.refundsCents, 500);
  assert.equal(totals.feesCents, 90);
  assert.equal(totals.conversationCents, 29);
});

test("customer guarantee refunds the remaining session and tip without a reason or staff role", async (t) => {
  const f = await fixture(t);
  await f.fund(1000);
  const id = await f.accept();
  await f.start(id);
  await f.connect(id);
  await f.advanceConnected(id, 60_000);
  await f.end(id);
  await f.act(f.customer, "wallet-tip", { bookingId: id, cents: 200 });
  await f.act(f.admin, "wallet-service-refund", { bookingId: id, cents: 9, reason: "Prior billing correction" });
  await f.act(f.admin, "wallet-tip-refund", { bookingId: id, cents: 50, reason: "Prior tip correction" });
  assert.equal((await f.call(id)).guarantee.refundableCents, 170);
  const result = await f.act(f.customer, "wallet-refund-guarantee", { bookingId: id, cents: 999999 }, "claim");
  assert.equal(result.baseRefundCents, 20);
  assert.equal(result.tipRefundCents, 150);
  assert.equal(result.simulated, true);
  const receipt = await f.call(id);
  assert.equal(receipt.chargeCents, 29);
  assert.equal(receipt.refundCents, 29);
  assert.equal(receipt.tipPrincipalCents, 200);
  assert.equal(receipt.tipRefundCents, 200);
  assert.equal(receipt.availableCents, 1000);
  assert.equal(receipt.guarantee.eligible, false);
  const { totals } = await f.finance();
  assert.equal(totals.hostCents, 0);
  assert.equal(totals.platformCents, 0);
  assert.equal(totals.tipsCents, 0);
  assert.equal(totals.outstandingCents, 1000);
  assert.ok(totals.feesCents > 0);
  f.tick(20 * 86_400_000);
  assert.deepEqual(await f.act(f.customer, "wallet-refund-guarantee", { bookingId: id }, "claim"), result);
  assert.deepEqual(await f.act(f.customer, "wallet-refund-guarantee", { bookingId: id }, "new-click"), result);
});

test("guarantee requires the owning active customer and an ended session inside the UTC calendar window", async (t) => {
  const f = await fixture(t);
  await f.fund(1000);
  const id = await f.accept();
  await f.start(id);
  await f.connect(id);
  await f.advanceConnected(id, 10_000);
  await assert.rejects(f.act(f.customer, "wallet-refund-guarantee", { bookingId: id }), { code: "GUARANTEE_UNAVAILABLE" });
  await f.end(id);
  await assert.rejects(f.act(f.other, "wallet-refund-guarantee", { bookingId: id }), { code: "NOT_FOUND" });
  await assert.rejects(f.act(f.host, "wallet-refund-guarantee", { bookingId: id }), { code: "NOT_FOUND" });
  f.db.sqlite.prepare("UPDATE mp_users SET status='SUSPENDED' WHERE id=?").run(f.customer.id);
  await assert.rejects(f.act(f.customer, "wallet-refund-guarantee", { bookingId: id }), { code: "ACCOUNT_UNAVAILABLE" });
  f.db.sqlite.prepare("UPDATE mp_users SET status='ACTIVE' WHERE id=?").run(f.customer.id);
  const call = await f.call(id);
  assert.equal(new Date(call.guarantee.deadlineAt).toISOString().endsWith("23:59:59.999Z"), true);
  const endedAt = f.db.sqlite.prepare("SELECT cursor_at FROM mp_wallet_calls WHERE booking_id=?").get(id).cursor_at;
  f.tick(call.guarantee.deadlineAt - endedAt);
  assert.equal((await f.act(f.customer, "wallet-refund-guarantee", { bookingId: id })).status, "REFUNDED");
  const late = await fixture(t);
  await late.fund(1000);
  const lateId = await late.accept();
  await late.start(lateId);
  await late.connect(lateId);
  await late.advanceConnected(lateId, 10_000);
  await late.end(lateId);
  const deadline = (await late.call(lateId)).guarantee.deadlineAt;
  const ended = late.db.sqlite.prepare("SELECT cursor_at FROM mp_wallet_calls WHERE booking_id=?").get(lateId).cursor_at;
  late.tick(deadline - ended + 1);
  assert.equal((await late.call(lateId)).guarantee.eligible, false);
  await assert.rejects(late.act(late.customer, "wallet-refund-guarantee", { bookingId: lateId }), { code: "GUARANTEE_UNAVAILABLE" });
  assert.equal(late.db.sqlite.prepare("SELECT COUNT(*) n FROM mp_wallet_guarantees").get().n, 0);
});

test("simultaneous guarantee clicks and staff corrections never refund more than the charge and tip", async (t) => {
  const f = await fixture(t);
  await f.fund(1000);
  const id = await f.accept();
  await f.start(id);
  await f.connect(id);
  await f.advanceConnected(id, 10_000);
  await f.end(id);
  await f.act(f.customer, "wallet-tip", { bookingId: id, cents: 200 });
  const results = await Promise.allSettled([
    f.act(f.customer, "wallet-refund-guarantee", { bookingId: id }, "claim-a"),
    f.act(f.customer, "wallet-refund-guarantee", { bookingId: id }, "claim-a"),
    f.act(f.customer, "wallet-refund-guarantee", { bookingId: id }, "claim-b"),
    f.act(f.admin, "wallet-service-refund", { bookingId: id, cents: 2, reason: "Concurrent staff correction" }),
  ]);
  assert.ok(results.slice(0, 3).every((result) => result.status === "fulfilled"));
  assert.deepEqual(results[0].value, results[1].value);
  assert.deepEqual(results[0].value, results[2].value);
  if (results[3].status === "rejected") assert.equal(results[3].reason.code, "REFUND_LIMIT");
  const receipt = await f.call(id);
  assert.equal(receipt.refundCents, 5);
  assert.equal(receipt.tipRefundCents, 200);
  assert.equal(receipt.availableCents, 1000);
  assert.equal(f.db.sqlite.prepare("SELECT COUNT(*) n FROM mp_wallet_guarantees").get().n, 1);
  await assert.rejects(f.act(f.admin, "wallet-tip-refund", { bookingId: id, cents: 1, reason: "Extra refund must fail" }), { code: "REFUND_LIMIT" });
});

test("a failed tip reversal rolls back the claim and base reversal together and can be retried", async (t) => {
  const f = await fixture(t);
  await f.fund(1000);
  const id = await f.accept();
  await f.start(id);
  await f.connect(id);
  await f.advanceConnected(id, 10_000);
  await f.end(id);
  await f.act(f.customer, "wallet-tip", { bookingId: id, cents: 200 });
  f.db.sqlite.exec("CREATE TRIGGER fail_test_tip BEFORE INSERT ON mp_wallet_ledger WHEN NEW.kind='TIP_REFUND' BEGIN SELECT RAISE(ABORT,'Injected tip failure'); END");
  await assert.rejects(f.act(f.customer, "wallet-refund-guarantee", { bookingId: id }, "retry-claim"), /Injected tip failure/);
  assert.equal(f.db.sqlite.prepare("SELECT COUNT(*) n FROM mp_wallet_guarantees").get().n, 0);
  assert.equal((await f.call(id)).refundCents, 0);
  assert.equal((await f.call(id)).tipRefundCents, 0);
  f.db.sqlite.exec("DROP TRIGGER fail_test_tip");
  assert.equal((await f.act(f.customer, "wallet-refund-guarantee", { bookingId: id }, "retry-claim")).tipRefundCents, 200);
  assert.equal((await f.call(id)).availableCents, 1000);
});

test("a tip racing a guarantee is either included in the refund or rejected without a deduction", async (t) => {
  for (const tipFirst of [true, false]) {
    const f = await fixture(t);
    await f.fund(1000);
    const id = await f.accept();
    await f.start(id);
    await f.connect(id);
    await f.advanceConnected(id, 10_000);
    await f.end(id);
    const tasks = [() => f.act(f.customer, "wallet-tip", { bookingId: id, cents: 200 }),
      () => f.act(f.customer, "wallet-refund-guarantee", { bookingId: id })];
    const results = await Promise.allSettled((tipFirst ? tasks : tasks.reverse()).map((run) => run()));
    assert.equal(results[tipFirst ? 1 : 0].status, "fulfilled");
    const receipt = await f.call(id);
    assert.equal(receipt.tipCents, 0);
    assert.equal(receipt.availableCents, 1000);
    await assert.rejects(f.act(f.customer, "wallet-tip", { bookingId: id, cents: 100 }), { code: "TIP_UNAVAILABLE" });
  }
});

test("guarantee request keys cannot be replayed against another booking or funding action", async (t) => {
  const f = await fixture(t);
  await f.fund(1000, "deposit");
  async function finish() {
    const id = await f.accept();
    await f.start(id);
    await f.connect(id);
    await f.advanceConnected(id, 10_000);
    await f.end(id);
    return id;
  }
  const first = await finish();
  await assert.rejects(f.act(f.customer, "wallet-refund-guarantee", { bookingId: first }, "deposit"), { code: "KEY_REUSED" });
  await f.act(f.customer, "wallet-refund-guarantee", { bookingId: first }, "claim");
  await assert.rejects(f.fund(500, "claim"), { code: "KEY_REUSED" });
  const second = await finish();
  await assert.rejects(f.act(f.customer, "wallet-refund-guarantee", { bookingId: second }, "claim"), { code: "KEY_REUSED" });
  await f.act(f.customer, "wallet-refund-guarantee", { bookingId: second }, "second-claim");
  assert.equal((await f.view()).availableCents, 1000);
});
