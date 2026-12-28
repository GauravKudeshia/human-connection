import test from "node:test";
import assert from "node:assert/strict";
import { marketplaceFixture } from "./marketplace-fixture.mjs";
import { seedStaffQueueHistory } from "./marketplace-queue-fixture.mjs";
import { createMarketplaceHttp } from "../lib/marketplace/http-router.mjs";
import { reportingDates, reportingWindow, staffSections, staffInterval } from "../app/beta/operations-model.mjs";

const now = Date.parse("2026-12-27T14:00:00Z");
const clock = () => now;
const day = 86400000;

async function fixture(t) {
  const f = await marketplaceFixture({ hostCount: 0, clock });
  t.after(() => f.db.close());
  const read = async (actor, resource, params = {}) => {
    const route = createMarketplaceHttp({
      clock, logger: () => {},
      contextFor: async () => ({ db:f.db, service:f.service, actor, config:{}, clock }),
    });
    const response = await route(new Request("https://example.test/api/marketplace?" +
      new URLSearchParams({ resource, ...params })));
    assert.match(response.headers.get("cache-control"), /no-store/);
    return { status:response.status, ...(await response.json()) };
  };
  return { ...f, read };
}

test("reporting dates include both endpoints and defer the current-day cutoff to the server", async t => {
  const f = await fixture(t);
  const dates = reportingDates(30, now);
  assert.deepEqual(dates, { from:"2026-11-28", to:"2026-12-27" });
  const window = reportingWindow(dates, now);
  assert.deepEqual(window.filters, { from:Date.parse("2026-11-28T00:00:00Z") });
  const report = await f.read(f.admin, "analytics", window.filters);
  assert.equal(report.status, 200);
  assert.equal(report.data.to, now);
  assert.equal(report.data.from, window.filters.from);
  assert.equal(report.data.wallet, undefined);
  assert.equal((await f.read(f.admin, "analytics", { ...window.filters,to:now+day })).status, 400);
  assert.deepEqual(reportingWindow({from:"2024-02-29",to:"2024-02-29"},now).filters,
    {from:Date.parse("2024-02-29"),to:Date.parse("2024-03-01")});
  assert.ok(reportingWindow(reportingDates(366,now),now).filters);
  for (const dates of [reportingDates(367,now), {from:"",to:"2026-10-10"},
    {from:"2026-11-10",to:"2026-11-09"},{from:"2026-02-29",to:"2026-03-01"},
    {from:"2026-12-27",to:"2026-12-28"}])
    assert.ok(reportingWindow(dates,now).error);
});

test("queue summaries are role scoped, aggregate only, capped, and require current staff MFA", async t => {
  const f = await fixture(t);
  seedStaffQueueHistory(f);
  const safety = await f.user("test-safety",["safety"],true);
  const finance = await f.user("test-finance",["finance"],true);
  const stale = await f.user("test-stale",["admin"],false);
  const summary = actor => f.read(actor, "operations-summary", {role:"admin"});
  const seed = f.db.sqlite.prepare(`INSERT INTO mp_safety_reports VALUES(?,?,?,NULL,
    'test',?,'private example',?,?,1,1,?,'private-fingerprint')`);
  seed.run("one",f.customer.id,f.other.id,"URGENT","ASSIGNED",safety.id,"one");
  seed.run("two",f.other.id,f.customer.id,"STANDARD","OPEN",null,"two");
  seed.run("three",f.customer.id,f.other.id,"URGENT","CLOSED",null,"three");
  assert.deepEqual((await summary(f.admin)).data,{checkedAt:now,
    counts:{applications:3,privacy:3,refunds:0,safety:2,urgent:1}});
  assert.deepEqual((await summary(safety)).data.counts,{safety:2,urgent:1});
  assert.deepEqual((await summary(f.reviewer)).data.counts,{applications:3});
  assert.deepEqual((await summary(finance)).data.counts,{refunds:0});
  assert.equal((await summary(f.customer)).status,403);
  assert.equal((await summary(stale)).error.code,"STEP_UP_REQUIRED");
  const accounts=(await f.read(safety,"accounts")).data;
  assert.equal(accounts.find(r=>r.id===f.other.id).can_change_status,1);
  assert.equal(accounts.find(r=>r.id===f.customer.id).can_change_status,0);
  f.db.sqlite.exec("UPDATE mp_host_profiles SET status='SUBMITTED'");
  assert.equal((await summary(f.reviewer)).data.counts.applications,101);
  f.db.sqlite.prepare("DELETE FROM mp_user_roles WHERE user_id=? AND role='finance'").run(finance.id);
  assert.equal((await summary(finance)).status,403);
});

test("account status never offers self suspension or a change to a closed account", async t => {
  const f=await fixture(t);
  f.db.sqlite.prepare("UPDATE mp_users SET status='CLOSED' WHERE id=?").run(f.customer.id);
  const accounts=(await f.read(f.admin,"accounts")).data;
  assert.equal(accounts.find(r=>r.is_self).id,f.admin.id);
  assert.equal(accounts.find(r=>r.is_self).can_change_status,0);
  assert.equal(accounts.find(r=>r.id===f.customer.id).can_change_status,0);
  assert.equal(accounts.find(r=>r.id===f.other.id).can_change_status,1);
});

test("staff navigation only includes authorized sections and retains the fast safety refresh", () => {
  const keys = (roles,wallet=true)=>staffSections(roles,wallet).map(section=>section.key);
  assert.equal(keys(["admin"]).length,22);
  assert.equal(keys(["admin"],false).length,19);
  assert.deepEqual(keys(["customer"]),[]);
  assert.deepEqual(keys(["finance"]),["refunds","financial-exceptions","transfers","wallet-finance","alerts"]);
  assert.ok(!keys(["safety"]).includes("analytics"));
  assert.ok(!keys(["host_reviewer"]).includes("accounts"));
  assert.equal(staffInterval("safety"),8000);
  assert.equal(staffInterval("analytics"),60000);
});
