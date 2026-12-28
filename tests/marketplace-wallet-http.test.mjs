import assert from "node:assert/strict";
import test from "node:test";
import { createMarketplaceHttp } from "../lib/marketplace/http-router.mjs";
import { marketplaceFixture } from "./marketplace-fixture.mjs";

const origin = "https://wallet.example.test";
const configuration = { MARKETPLACE_MODE: "staging", MARKETPLACE_WALLET_SIMULATION: "true" };
const start = Date.parse("2026-11-24T15:00:00Z");

async function setup(t, initialTime = start) {
  let now = initialTime;
  const clock = () => now;
  const f = await marketplaceFixture({ clock, walletSimulation: true });
  t.after(() => f.db.close());
  const route = (actor, config = configuration) => createMarketplaceHttp({
    clock, logger: () => {},
    contextFor: async () => ({ db: f.db, service: f.service, actor, config, clock }),
  });
  const read = async (actor, resource, params = {}, config = configuration) => {
    const res = await route(actor, config)(new Request(origin + "/api/marketplace?" +
      new URLSearchParams({ resource, ...params })));
    return { status: res.status, ...(await res.json()) };
  };
  const post = async (actor, action, payload = {}, key = crypto.randomUUID(), config = configuration) => {
    const res = await route(actor, config)(new Request(origin + "/api/marketplace", {
      method: "POST", headers: { origin, "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify({ action, payload }),
    }));
    return { status: res.status, ...(await res.json()) };
  };
  const rate = (host, cents) => f.db.prepare(
    `INSERT INTO mp_simulated_host_rates(id,host_id,tier,rate_cents,actor_id,request_key,action,effective_at)
     VALUES(?,?,'ELITE',?,?,?,'APPROVED',?)`,
  ).bind(crypto.randomUUID(), host.id, cents, f.admin.id, crypto.randomUUID(), now).run();
  return { ...f, read, post, rate, time: (time) => { now = time; } };
}

async function paired(t, experience = "laugh") {
  const f = await setup(t);
  const [host] = f.hosts;
  const requested = await f.post(f.customer, "reserve", { ...f.choice, hostId: host.id, experience, style: null });
  assert.equal(requested.status, 200, JSON.stringify(requested));
  const id = requested.result.booking.id;
  const act = (who, action, data = {}) => f.post(who,action,{bookingId:id,...data});
  assert.equal((await act(host,"accept")).status,200);
  assert.equal((await f.post(f.customer,"wallet-fund",{cents:1000})).status,200);
  assert.equal((await act(f.customer,"wallet-start")).status,200);
  for(const who of [host,f.customer]) assert.equal((await act(who,"wallet-presence",{connected:true})).status,200);
  return { ...f, host, id, act, readCard: who=>f.read(who,"activity",{id}),
    turn: (who,operation,revision,options={})=>act(who,"activity",{operation,revision,...options}) };
}

test("paired choices stay hidden until both participants pick, with no crossover between rounds",async t=>{
  const {customer,other,host,readCard,turn,act,db}=await paired(t);
  assert.equal((await turn(customer,"select",0,{activityId:"laugh-banter"})).status,200);
  assert.equal((await turn(customer,"pick",1,{choice:"free text"})).status,400);
  assert.equal((await turn(other,"pick",1,{choice:1})).status,404);
  assert.equal((await turn(host,"pick",1,{choice:1})).status,200);
  assert.deepEqual((await readCard(customer)).data.turn,{own:null,other:null});
  assert.deepEqual((await readCard(host)).data.turn,{own:1,other:null});
  assert.equal((await readCard(other)).status,404);
  assert.equal((await turn(host,"pick",1,{choice:0})).status,409);
  assert.equal((await turn(host,"pick",1,{choice:1})).status,200);
  assert.equal((await turn(customer,"pick",1,{choice:0})).status,200);
  assert.deepEqual((await readCard(customer)).data.turn,{own:0,other:1});
  assert.deepEqual((await readCard(host)).data.turn,{own:1,other:0});
  assert.equal((await turn(host,"advance",1)).status,200);
  assert.equal((await turn(customer,"pick",1,{choice:0})).status,409);
  assert.deepEqual((await readCard(host)).data.turn,{own:null,other:null});
  const votes=await Promise.all([turn(host,"pick",2,{choice:0}),turn(customer,"pick",2,{choice:0})]);
  assert.deepEqual(votes.map(v=>v.status),[200,200]);
  assert.deepEqual((await readCard(customer)).data.turn,{own:0,other:0});
  assert.equal((await turn(customer,"advance",2)).status,200);
  assert.equal((await turn(host,"advance",3)).status,409);
  assert.equal((await turn(host,"complete",3)).status,200);
  assert.equal((await turn(host,"pick",4,{choice:1})).status,409);
  assert.equal((await turn(customer,"advance",4)).status,409);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM mp_activity_events").first()).n,4);
  await act(customer,"wallet-end");
  assert.equal((await readCard(customer)).data.turn,undefined);
});

test("only a guest controls listening cues, which disappear on disconnect, clear or end",async t=>{
  const {customer,host,other,readCard,turn,act}=await paired(t,"hear");
  assert.equal((await turn(host,"pace",0,{choice:0})).status,403);
  assert.equal((await turn(customer,"pace",0,{choice:"1"})).status,400);
  assert.equal((await turn(customer,"pace",0,{choice:3})).status,400);
  for (const choice of [0,1,2,null,0]) {
    assert.equal((await turn(customer,"pace",0,{choice})).status,200);
    assert.equal((await readCard(host)).data.pace,choice);
  }
  assert.equal((await readCard(other)).status,404);
  await act(host,"wallet-presence",{connected:false});
  assert.ok((await readCard(host)).data?.pace == null);
  assert.equal((await turn(customer,"pace",0,{choice:2})).status,409);
  await act(customer,"wallet-end");
  assert.ok((await readCard(customer)).data?.pace == null);
});

test("clue rounds expire and simulated choices cannot cross a stopped connection or a skipped card",async t=>{
  const {customer,host,turn,readCard,act,db,id}=await paired(t,"distract");
  assert.equal((await turn(customer,"pace",0,{choice:1})).status,400);
  assert.equal((await turn(host,"select",0,{activityId:"distract-games"})).status,200);
  assert.equal((await turn(customer,"pick",1,{choice:0})).status,200);
  await db.prepare("UPDATE mp_shared_turns SET expires_at=1 WHERE booking_id=?").bind(id).run();
  assert.deepEqual((await readCard(customer)).data.turn,{own:null,other:null});
  assert.equal((await turn(host,"pick",1,{choice:1})).status,200);
  assert.deepEqual((await readCard(host)).data.turn,{own:1,other:null});
  assert.equal((await turn(customer,"clear",1)).status,200);
  assert.equal((await turn(customer,"pick",2,{choice:0})).status,409);
  assert.equal((await turn(host,"select",2,{activityId:"distract-games"})).status,200);
  assert.equal((await turn(customer,"pick",3,{choice:1})).status,200);
  assert.deepEqual((await readCard(customer)).data.turn,{own:1,other:null});
  await act(host,"wallet-end");
  assert.equal((await turn(customer,"pick",3,{choice:1})).status,409);
  assert.ok(!(await readCard(customer)).data.turn);
  const {pruneTurns} = await import("../lib/marketplace/shared-turns.mjs");
  await pruneTurns(db,start+301000).run();
  assert.equal(await db.prepare("SELECT * FROM mp_shared_turns").first(),null);
});

test("authenticated metered booking, settlement and receipts do not invoke sandbox checkout", async (t) => {
  const f = await setup(t);
  const [host] = f.hosts;
  assert.equal((await f.read(f.customer, "me")).data.walletSimulation, true);
  assert.equal((await f.read(f.customer, "wallet", {}, {})).error.code, "WALLET_DISABLED");
  assert.equal((await f.post(f.customer, "wallet-fund", { cents: 500 }, "disabled", {
    ...configuration, MARKETPLACE_MODE: "production",
  })).error.code, "WALLET_DISABLED");
  const profiles = await f.read(f.customer, "hosts", { ...f.choice, hostId: host.id });
  assert.equal(profiles.data[0].rateCents, 29);
  assert.equal(profiles.data[0].simulatedRatings.eligibleReviews, 0);
  const requested = await f.post(f.customer, "reserve", { ...f.choice, hostId: host.id, rateCents: 1 });
  assert.equal(requested.status, 200, JSON.stringify(requested));
  const bookingId = requested.result.booking.id;
  await f.rate(host, 137);
  const accepted = await f.post(host, "accept", { bookingId });
  assert.equal(accepted.status, 200, JSON.stringify(accepted));
  assert.equal((await f.read(f.customer, "booking", { id: bookingId })).data.quote.rateCents, 29);
  assert.equal((await f.post(f.customer, "checkout", { bookingId })).error.code, "WALLET_REQUIRED");
  assert.equal((await f.post(f.customer, "wallet-start", { bookingId })).error.code, "INSUFFICIENT_FUNDS");
  assert.equal((await f.post(f.customer, "wallet-fund", { cents: 1000 })).result.status, "CONFIRMED");
  assert.equal((await f.post(f.customer, "wallet-start", { bookingId })).result.status, "READY");
  assert.equal((await f.read(f.other, "wallet-call", { id: bookingId })).status, 404);
  assert.equal((await f.post(f.other, "wallet-presence", { bookingId, connected: true })).status, 404);
  const activity = { bookingId, operation: "select", activityId: "laugh-banter", revision: 0 };
  assert.equal((await f.post(f.customer, "activity", activity)).error.code, "INVALID_STATE");
  for (const participant of [f.customer, host])
    assert.equal((await f.post(participant, "wallet-presence", { bookingId, connected: true })).status, 200);
  assert.equal((await f.post(f.customer, "activity", activity)).status, 200);
  assert.equal((await f.read(host, "activity", { id: bookingId })).data.activity_id, "laugh-banter");
  f.time(start + 10_000);
  assert.equal((await f.post(f.customer, "wallet-end", { bookingId })).result.chargeCents, 5);
  assert.equal((await f.post(f.customer, "wallet-tip", { bookingId, cents: 200 })).result.tipCents, 200);
  const receipt = (await f.read(f.customer, "receipt", { id: bookingId })).data;
  assert.equal(receipt.simulated, true);
  assert.deepEqual(receipt.receipt, {
    baseCharge: 5, baseRefund: 0, tipCharge: 200, tipRefund: 0, net: 205, deliveredMs: 10_000, currency: "USD",
  });
  assert.equal((await f.read(f.customer, "wallet-finance")).status, 403);
  const { totals } = (await f.read(f.admin, "wallet-finance")).data;
  assert.equal(totals.outstandingCents, 795);
  assert.equal(totals.hostCents, 4);
  assert.equal(totals.platformCents, 1);
  assert.equal(totals.tipsCents, 200);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM mp_payments").first()).n, 0);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM mp_video_rooms").first()).n, 0);
  assert.equal((await f.post(f.other, "wallet-refund-guarantee", { bookingId })).status, 404);
  const refunded = await f.post(f.customer, "wallet-refund-guarantee", { bookingId }, "customer-guarantee");
  assert.equal(refunded.status, 200, JSON.stringify(refunded));
  assert.equal(refunded.result.baseRefundCents, 5);
  assert.equal(refunded.result.tipRefundCents, 200);
  assert.equal((await f.read(f.customer, "wallet")).data.availableCents, 1000);
  const finalReceipt = (await f.read(f.customer, "receipt", { id: bookingId })).data;
  assert.equal(finalReceipt.receipt.net, 0);
  assert.equal(finalReceipt.receipt.tipCharge, 200);
  assert.equal(finalReceipt.receipt.tipRefund, 200);
  assert.equal(finalReceipt.guarantee.claim.id, refunded.result.claimId);
  const report = await f.read(f.admin, "analytics", { from: start });
  assert.equal(report.status, 200);
  assert.deepEqual(report.data.wallet, { calls: 1, connected: 1, usageMs: 10000, guarantees: 1 });
  assert.equal(report.data.counts.requested, 0);
  assert.equal((await f.read(f.admin, "analytics", { from: start + 1 })).data.wallet.calls, 0);
  assert.equal((await f.read(f.customer, "analytics")).status, 403);
  assert.equal((await f.post(f.customer, "wallet-refund-guarantee", { bookingId }, "customer-guarantee", {
    ...configuration, MARKETPLACE_MODE: "production",
  })).error.code, "WALLET_DISABLED");
});

test("scheduled wallet rates remain locked across a host price change and check-in", async (t) => {
  const f = await setup(t, start - 60 * 60_000);
  const [host] = f.hosts;
  const block = await f.post(host, "schedule-block-save", {
    startsLocal: "2026-11-24T10:00", endsLocal: "2026-11-24T12:00", timeZone: "America/New_York",
  });
  assert.equal(block.status, 200, JSON.stringify(block));
  const slots = await f.read(f.customer, "schedule-slots", { ...f.choice, hostId: host.id });
  const [slot] = slots.data.slots;
  assert.equal(slot.rateCents, 29);
  const selected = { ...f.choice, slotId: slot.id, expectedPriceCents: 29, expectedCurrency: "USD" };
  const held = await f.post(f.customer, "schedule-reserve", selected);
  assert.equal(held.status, 200, JSON.stringify(held));
  const reservation = held.result.reservation;
  assert.equal(reservation.model, "metered-wallet");
  await f.rate(host, 99);
  assert.equal((await f.post(f.other, "schedule-reserve", selected)).error.code, "SCHEDULE_PRICE_CHANGED");
  f.time(start);
  await f.post(host, "heartbeat", { available: true });
  const checkIn = await f.post(f.customer, "schedule-check-in", { reservationId: reservation.id });
  assert.equal(checkIn.status, 200, JSON.stringify(checkIn));
  assert.equal(checkIn.result.booking.quote.rateCents, 29);
  const bookingId = checkIn.result.booking.id;
  const accepted = await f.post(host, "accept", { bookingId });
  assert.equal(accepted.status, 200, JSON.stringify(accepted));
  assert.equal((await f.read(f.customer, "booking", { id: bookingId })).data.quote.rateCents, 29);
  assert.equal((await f.post(f.customer, "wallet-fund", { cents: 500 })).result.status, "CONFIRMED");
  assert.equal((await f.post(f.customer, "wallet-start", { bookingId })).result.endsAt, slot.endsAt);
});
