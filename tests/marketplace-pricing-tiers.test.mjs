import test from "node:test";
import assert from "node:assert/strict";
import { marketplaceFixture } from "./marketplace-fixture.mjs";
import { createPricingTiers, currentHostRate, simulatedReviewStatistics } from "../lib/marketplace/pricing-tiers.mjs";
import { reviewStatistics } from "../lib/marketplace/reviews.mjs";
import { walletQuoteFor } from "../lib/marketplace/pricing.mjs";
import { readMarketplace } from "../lib/marketplace/http-handlers.mjs";

async function setup(t, { hostCount = 1, ...options } = {}) {
  const f = await marketplaceFixture({ hostCount });
  t.after(() => f.db.close());
  const [host] = f.hosts;
  const tiers = createPricingTiers(f.db, { authorize: f.service.authorize, clock: f.clock, ...options });
  const status = () => tiers.read(host, "host-pricing");
  const act = (actor, action, payload, key = crypto.randomUUID()) => tiers.act(actor, action, payload, key);
  const apply = (tier, key) => act(host, "pricing-apply", { tier }, key);
  const decide = (applicationId, decision = "APPROVED", actor = f.admin) =>
    act(actor, "pricing-decision", { applicationId, decision, reason: "Documented fixture assessment." });
  const read = (actor, resource, id) => tiers.read(actor, resource, id);
  return { ...f, host, status, apply, decide, actTier: act, readTier: read };
}

function seed(f, count, {
  offset = 0, usageMs = 5 * 60_000, charged = true, review = true, wallet = true,
  ratingFor = () => 5, comfortFor = () => 5, bookingStatus = "COMPLETED",
  customers = [f.customer, f.other], fakeOwner, recordCharge = true,
} = {}) {
  const { sqlite } = f.db;
  const insertBooking = sqlite.prepare(
    `INSERT INTO mp_bookings VALUES(?,?,?,?,'fixture','laugh',15,'video','en','{}',?,'USD',?,?,?,?)`,
  );
  const insertPayment = sqlite.prepare("INSERT INTO mp_payments VALUES(?,?,?,'CAPTURED',1000,'USD',?,?)");
  const insertCall = sqlite.prepare(
    `INSERT INTO mp_wallet_calls(booking_id,customer_id,host_id,status,rate_cents,host_share_bps,
       policy_version,starts_at,ends_at,cursor_at,idle_deadline,usage_ms,charge_cents,host_cents)
     VALUES(?,?,?,'ENDED',29,8000,'wallet-usd-v1',?,?,?,?,?,?,?)`,
  );
  const insertFunding = sqlite.prepare(
    `INSERT OR IGNORE INTO mp_wallet_ledger(id,customer_id,booking_id,actor_id,request_key,kind,amount_cents,
       wallet_delta_cents,created_at) VALUES(?,?,NULL,?,?,'FUNDING',1000000,1000000,?)`,
  );
  const insertCharge = sqlite.prepare(
    `INSERT INTO mp_wallet_ledger(id,customer_id,booking_id,actor_id,request_key,kind,
       amount_cents,wallet_delta_cents,host_cents,platform_cents,created_at)
     VALUES(?,?,?,?,?,'USAGE',145,-145,116,29,?)`,
  );
  const insertReview = sqlite.prepare("INSERT INTO mp_reviews VALUES(?,?,?,NULL,NULL,?)");
  const insertDetails = sqlite.prepare("INSERT INTO mp_review_details VALUES(?,?,NULL,'NONE',0)");
  const ids = [];
  sqlite.exec("BEGIN");
  try {
    for (let index = offset; index < offset + count; index++) {
      const customer = customers[index % customers.length];
      const id = "tier-conversation-" + index;
      const rateExpires = f.clock() + 2000;
      insertBooking.run(id, customer.id, f.host.id, id, wallet ? 0 : 1000, bookingStatus, rateExpires, f.clock(), f.clock());
      if (wallet) {
        const started = f.clock() - usageMs;
        insertCall.run(id, customer.id, f.host.id, started, f.clock(), f.clock(), rateExpires,
          usageMs, charged ? 145 : 0, charged ? 116 : 0);
        if (charged && recordCharge) {
          const fundingId = "testing-funding-" + customer.id;
          insertFunding.run(fundingId, customer.id, customer.id, fundingId, started - 1);
          insertCharge.run("usage-" + id, customer.id, id, customer.id, "usage-" + id, f.clock());
        }
      } else insertPayment.run("legacy-payment-" + id, id, "test-provider-" + id, f.clock(), f.clock());
      if (review) {
        insertReview.run(id, fakeOwner?.id ?? customer.id, ratingFor(index), f.clock());
        insertDetails.run(id, comfortFor(index));
      }
      ids.push(id);
    }
    sqlite.exec("COMMIT");
  } catch (error) {
    sqlite.exec("ROLLBACK");
    throw error;
  }
  return ids;
}

function reverse(f, id) {
  return f.db.prepare(
    `INSERT INTO mp_wallet_ledger(id,customer_id,booking_id,actor_id,request_key,kind,
       amount_cents,wallet_delta_cents,host_cents,platform_cents,created_at)
     SELECT ?,customer_id,booking_id,?,?,'SERVICE_REFUND',1,1,-1,0,?
     FROM mp_wallet_calls WHERE booking_id=?`,
  ).bind("reverse-" + id, f.admin.id, "reverse-" + id, f.clock(), id).run();
}

test("discovery reads host details in a fixed number of queries and preserves profile visibility", async (t) => {
  const f = await marketplaceFixture({ hostCount: 12, walletSimulation: true });
  t.after(() => f.db.close());
  const [host, blocked, unrated] = f.hosts;
  const firstHost = { ...f, host };
  const [walletBooking] = seed(firstHost, 1, { ratingFor: () => 3, comfortFor: () => 4 });
  const legacyBookings = seed(firstHost, 5, { offset: 1, wallet: false });
  const setReview = f.db.sqlite.prepare(
    "UPDATE mp_review_details SET review_text=?,publication_status=? WHERE booking_id=?",
  );
  for (const [index, id] of legacyBookings.entries()) {
    setReview.run(`Legacy review ${index}`, index === 4 ? "PENDING" : "APPROVED", id);
  }
  const [blockedBooking] = seed({ ...f, host: blocked }, 1, { offset: 6, wallet: false });
  setReview.run("Blocked host review", "APPROVED", blockedBooking);
  await f.act(f.customer, "block", { userId: blocked.id });
  f.db.sqlite.prepare("UPDATE mp_reviews SET private_feedback=? WHERE booking_id=?")
    .run("Private wallet note", walletBooking);
  const rate = f.db.sqlite.prepare(`INSERT INTO mp_simulated_host_rates(
    id,host_id,tier,rate_cents,actor_id,request_key,action,effective_at)
    VALUES(?,?,'ELITE',?,?,?,'ELITE_RATE',?)`);
  rate.run("earlier-rate", host.id, 42, host.id, "old", f.clock());
  rate.run("current-rate", host.id, 47, host.id, "new", f.clock());
  f.db.sqlite.prepare("UPDATE mp_certifications SET expires_at=? WHERE host_id=? AND experience='hear'")
    .run(f.clock() - 1, host.id);
  const photo = f.db.sqlite.prepare(`INSERT INTO mp_profile_photos(
    id,host_id,object_key,content_type,byte_length,alt_text,consent_at,status,
    created_at,updated_at,request_key,fingerprint)
    VALUES(?,?,?,'image/png',100,?,?,?,0,?,?,'fixture')`);
  photo.run("old-photo", host.id, "old-photo", "Older portrait", 1, "APPROVED", 1, "old");
  photo.run("approved-photo", host.id, "approved-photo", "Latest portrait", 1, "APPROVED", 2, "new");
  photo.run("pending-photo", host.id, "pending-photo", "Unreviewed portrait", 1, "PENDING", 3, "pending");
  const intro = f.db.sqlite.prepare(`INSERT INTO mp_intro_media(
    id,host_id,object_key,content_type,byte_length,checksum,transcript,consent_at,duration_seconds,
    status,request_key,fingerprint,created_at,updated_at)
    VALUES(?,?,?,'video/mp4',100,'fixture',?,1,15,?,?,'fixture',?,0)`);
  intro.run("old-intro", host.id, "old-intro", "Older introduction", "APPROVED", "old", 1);
  intro.run("approved-intro", host.id, "approved-intro", "Latest introduction", "APPROVED", "new", 2);
  intro.run("pending-intro", host.id, "pending-intro", "Unreviewed introduction", "PENDING", "pending", 3);

  const prepare = f.db.prepare;
  let queries = 0;
  f.db.prepare = (...args) => {
    queries++;
    return prepare(...args);
  };
  const context = {
    db: f.db, actor: f.customer, service: f.service, clock: f.clock,
    config: { MARKETPLACE_MODE: "staging", MARKETPLACE_WALLET_SIMULATION: "true" },
  };
  const single = await readMarketplace(context, "hosts", null, { ...f.choice, hostId: host.id });
  const singleQueries = queries;
  queries = 0;
  const profiles = await readMarketplace(context, "hosts", null, f.choice);
  assert.equal(profiles.length, 11);
  assert(queries <= 14, `Discovery issued ${queries} database queries for 11 profiles`);
  assert.equal(queries, singleQueries);
  t.diagnostic(`Discovery used ${queries} database queries for both one and eleven profiles.`);
  assert(!profiles.some((profile) => profile.user_id === blocked.id));
  assert(!JSON.stringify(profiles).includes("Private wallet note"));
  assert(!JSON.stringify(profiles).includes("Blocked host review"));
  const rated = profiles.find((profile) => profile.user_id === host.id);
  assert.deepEqual(rated, single[0]);
  assert.equal(rated.rateCents, 47);
  assert.equal(rated.pricingTier, "ELITE");
  assert.equal(rated.simulatedRatings.eligibleReviews, 1);
  assert.equal(rated.simulatedRatings.averageRating, 3.5);
  assert.equal(rated.statistics.delivered, 5);
  assert.equal(rated.statistics.averageRating, 5);
  assert.deepEqual(rated.writtenReviews, ["Legacy review 0", "Legacy review 1", "Legacy review 2"]);
  assert.deepEqual(rated.photo, { id: "approved-photo", alt_text: "Latest portrait" });
  assert.equal(rated.intro.id, "approved-intro");
  assert.equal(rated.intro.transcript, "Latest introduction");
  assert(rated.repeatGuest);
  assert.deepEqual(rated.certifications.map(({ experience }) => experience).sort(), ["distract", "laugh"]);
  const starter = profiles.find((profile) => profile.user_id === unrated.id);
  assert.equal(starter.rateCents, 29);
  assert.equal(starter.simulatedRatings.averageRating, null);
  assert.equal(starter.statistics.ratings, 0);
  assert.deepEqual(starter.writtenReviews, []);
  assert.equal(starter.repeatGuest, false);
});

test("Established needs 400 meaningful reviews and an independent administrative approval", async (t) => {
  const f = await setup(t);
  seed(f, 399);
  const [short] = seed(f, 1, { offset: 399, usageMs: 60_000 });
  seed(f, 1, { offset: 400, wallet: false });
  seed(f, 1, { offset: 401, fakeOwner: f.host });
  seed(f, 1, { offset: 402, recordCharge: false });
  seed(f, 1, { offset: 403, comfortFor: () => null });
  assert.equal((await f.status()).reviews.eligibleReviews, 399);
  const relaxed = createPricingTiers(f.db, { authorize: f.service.authorize, clock: f.clock, minimumUsageMs: 60_000 });
  assert.equal((await relaxed.read(f.host, "host-pricing")).reviews.eligibleReviews, 400);
  assert.equal((await simulatedReviewStatistics(f.db, f.host.id)).eligibleReviews, 400);
  assert.equal((await reviewStatistics(f.db, f.host.id)).ratings, 1);
  assert.equal((await f.status()).history.length, 0);
  await assert.rejects(() => f.apply("ESTABLISHED"), { code: "INVALID_STATE" });
  await assert.rejects(() => f.actTier(f.host, "pricing-set-rate", { rateCents: 40 }), { code: "FORBIDDEN" });
  const [eligible] = seed(f, 1, { offset: 404 });
  assert.equal((await f.status()).eligibility.ESTABLISHED, true);
  assert.equal((await f.status()).reviews.eligibleReviews, 400);
  const applied = await f.apply("ESTABLISHED", "established-review");
  assert.equal(applied.status, "PENDING");
  assert.equal((await f.apply("ESTABLISHED", "established-review")).replayed, true);
  const notified = f.db.sqlite.prepare("SELECT user_id FROM mp_notifications WHERE kind='operations_alert'").all();
  assert.deepEqual(notified.map((row) => row.user_id), [f.admin.id]);
  await assert.rejects(() => f.apply("ELITE", "established-review"), { code: "KEY_REUSED" });
  await assert.rejects(() => f.decide(applied.id, "APPROVED", f.reviewer), { code: "FORBIDDEN" });
  const unsteppedAdmin = await f.user("without-admin-mfa", ["admin"]);
  await assert.rejects(() => f.decide(applied.id, "APPROVED", unsteppedAdmin), { code: "STEP_UP_REQUIRED" });
  const adminAsHost = await f.user("test-host-0", ["admin"], true);
  await assert.rejects(() => f.decide(applied.id, "APPROVED", adminAsHost), { code: "NOT_FOUND" });
  const pending = await f.readTier(f.admin, "pricing-applications");
  assert.equal(pending[0].id, applied.id);
  assert.equal(pending[0].openSafetyReports, 0);
  assert.equal(pending[0].mode, "simulated");
  assert(!JSON.stringify(pending).includes(short));
  await reverse(f, eligible);
  await assert.rejects(() => f.decide(applied.id), { code: "INVALID_STATE" });
  assert.equal((await f.readTier(f.admin, "pricing-review-integrity", f.host.id)).some(
    (row) => row.bookingId === eligible && row.flags.includes("Service charge reversed"),
  ), true);
  seed(f, 1, { offset: 405 });
  await f.decide(applied.id);
  assert.deepEqual({ ...(await currentHostRate(f.db, f.host.id)) }, { tier: "ESTABLISHED", rateCents: 40 });
  assert.equal((await f.status()).eligibility.ESTABLISHED, false);
  assert.equal(f.db.sqlite.prepare(
    "SELECT COUNT(*) n FROM mp_operator_alerts WHERE kind='simulated_pricing_application' AND resolved_at IS NOT NULL",
  ).get().n, 1);
});

test("Elite uses both score dimensions exactly and custom prices apply prospectively", async (t) => {
  const f = await setup(t);
  seed(f, 999, { ratingFor: (index) => index < 420 ? 4 : 5 });
  assert.equal((await f.status()).eligibility.ELITE, false);
  seed(f, 1, { offset: 999 });
  const almost = await f.status();
  assert.equal(almost.reviews.eligibleReviews, 1000);
  assert.equal(almost.reviews.averageRating, 4.79);
  assert.equal(almost.eligibility.ELITE, false);
  await assert.rejects(() => f.apply("ELITE"), { code: "INVALID_STATE" });
  const oldQuote = walletQuoteFor(f.choice, await currentHostRate(f.db, f.host.id));
  for (let index = 0; index < 20; index++)
    f.db.sqlite.prepare("UPDATE mp_reviews SET rating=5 WHERE booking_id=?").run("tier-conversation-" + index);
  assert.equal((await f.status()).reviews.averageRating, 4.8);
  const submitted = await f.apply("ELITE");
  assert.equal((await f.status()).tier, "STARTER");
  await f.decide(submitted.id);
  assert.equal((await f.status()).tier, "ELITE");
  const update = (actor, rateCents, key) => f.actTier(actor, "pricing-set-rate", { rateCents }, key);
  await assert.rejects(() => update(f.customer, 493, "forged"), { code: "FORBIDDEN" });
  await assert.rejects(() => update(f.host, 0, "bad-zero"), { code: "VALIDATION" });
  await assert.rejects(() => update(f.host, 4.5, "bad-decimal"), { code: "VALIDATION" });
  await update(f.host, 493, "custom-rate");
  await update(f.host, 1010, "new-rate");
  await update(f.host, 493, "custom-rate");
  await assert.rejects(() => update(f.host, 5010, "custom-rate"), { code: "KEY_REUSED" });
  const newestQuote = walletQuoteFor(f.choice, await currentHostRate(f.db, f.host.id));
  assert.equal(newestQuote.rateCents, 1010);
  assert.equal(oldQuote.rateCents, 29);
  assert.equal(newestQuote.hostShareBasisPoints, 8000);
  assert.deepEqual((await f.status()).history.map((change) => change.rateCents), [1010, 493, 29]);
  f.db.sqlite.prepare("UPDATE mp_reviews SET rating=5 WHERE booking_id='tier-conversation-20'").run();
  assert((await f.status()).reviews.averageRating > 4.8);
});

test("wallet reviews enforce ownership, support private service feedback and remain separate from legacy public scores", async (t) => {
  const f = await setup(t);
  const [valid] = seed(f, 1, { usageMs: 60_000, review: false });
  const [failed] = seed(f, 1, { offset: 1, usageMs: 0, charged: false, review: false, bookingStatus: "FAILED_SERVICE" });
  const [legacy] = seed(f, 1, { offset: 2, wallet: false });
  const [both] = await Promise.all([
    f.act(f.customer, "review", { bookingId: valid, rating: 5, comfortRating: 2 }, "first-wallet-review"),
    f.act(f.customer, "review", { bookingId: valid, rating: 5, comfortRating: 2 }, "first-wallet-review"),
  ]);
  assert.equal(both.saved, true);
  assert.equal((await f.service.read(f.customer, "my-review", valid)).simulated, true);
  assert.equal((await simulatedReviewStatistics(f.db, f.host.id)).averageRating, 3.5);
  assert.equal((await reviewStatistics(f.db, f.host.id)).averageRating, 5);
  assert.equal((await f.status()).reviews.eligibleReviews, 0);
  await assert.rejects(() => f.act(f.host, "review", { bookingId: valid, rating: 5 }), { code: "NOT_FOUND" });
  await assert.rejects(() => f.act(f.customer, "review", {
    bookingId: valid, rating: 5, comfortRating: 5, reviewText: "Private rehearsal only",
  }), { code: "VALIDATION" });
  await assert.rejects(() => f.act(f.other, "review", { bookingId: failed, rating: 5 }), { code: "INVALID_STATE" });
  await f.act(f.other, "review", { bookingId: failed, privateFeedback: "I could not connect." });
  const own = await f.service.read(f.other, "my-review", failed);
  assert.equal(own.privateEligible, true);
  assert.equal(own.eligible, false);
  assert.equal(own.review.privateFeedback, "I could not connect.");
  assert.equal((await f.service.read(f.customer, "my-review", legacy)).simulated, undefined);
  assert.equal(f.db.sqlite.prepare("SELECT COUNT(*) n FROM mp_reviews WHERE booking_id=?").get(valid).n, 1);
});

test("flags are advisory, exclusion and suspension require staff, and the original reviewer cannot decide an appeal", async (t) => {
  const f = await setup(t);
  const [eligible] = seed(f, 400, { customers: [f.customer] });
  const sample = await f.readTier(f.admin, "pricing-review-integrity", f.host.id);
  assert(sample.some((item) => item.flags.includes("Repeated scores from the same account")));
  assert.equal((await f.status()).reviews.eligibleReviews, 400);
  const submitted = await f.apply("ESTABLISHED");
  await f.decide(submitted.id, "DENIED");
  const appeal = (kind, subjectId) => f.actTier(f.host, "pricing-appeal", {
    subjectId, kind, reason: "Request an independent review.",
  });
  const denied = await appeal("APPLICATION", submitted.id);
  const adminTwo = await f.user("independent-pricing-admin", ["admin"], true);
  const decideAppeal = (appealId, actor = adminTwo) =>
    f.actTier(actor, "pricing-appeal-decision", { appealId, decision: "APPROVED", reason: "Independent review complete." });
  await assert.rejects(() => decideAppeal(denied.id, f.admin), { code: "FORBIDDEN" });
  assert.equal((await f.readTier(adminTwo, "pricing-appeals"))[0].id, denied.id);
  await decideAppeal(denied.id);
  assert.equal((await f.status()).applications[0].status, "PENDING");
  await f.decide(submitted.id);
  await assert.rejects(() => f.actTier(f.host, "pricing-integrity", {
    bookingId: eligible, decision: "EXCLUDE", reason: "Unauthorized.",
  }), { code: "FORBIDDEN" });
  await f.actTier(f.admin, "pricing-integrity", { bookingId: eligible, decision: "EXCLUDE", reason: "Confirmed issue." });
  assert.equal((await f.status()).reviews.eligibleReviews, 399);
  const [excluded] = (await f.status()).exclusions;
  const reviewAppeal = await appeal("REVIEW", excluded.id);
  await decideAppeal(reviewAppeal.id);
  assert.equal((await f.status()).reviews.eligibleReviews, 400);
  const suspended = await f.actTier(f.admin, "pricing-suspend", { hostId: f.host.id, reason: "Manual suspension." });
  assert.equal((await f.status()).tier, "STARTER");
  const suspensionAppeal = await appeal("SUSPENSION", suspended.id);
  await decideAppeal(suspensionAppeal.id);
  assert.equal((await f.status()).tier, "ESTABLISHED");
  assert.deepEqual((await f.status()).history.map((row) => row.action), ["REINSTATED", "SUSPENDED", "APPROVED"]);
});

test("shared reviewing patterns across hosts surface for staff review without automatically discounting scores", async (t) => {
  const f = await setup(t, { hostCount: 3 });
  const third = await f.user("third-reviewer-fixture");
  f.hosts.forEach((host, index) => seed({ ...f, host }, 3, {
    offset: index * 3, customers: [f.customer, f.other, third],
  }));
  const cases = await f.readTier(f.admin, "pricing-review-integrity", f.host.id);
  assert.equal(cases.length, 3);
  assert(cases.every((entry) => entry.flags.some((flag) => flag.startsWith("Multiple accounts"))));
  assert.equal((await f.status()).reviews.eligibleReviews, 3);
});
