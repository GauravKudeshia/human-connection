import test from "node:test";
import assert from "node:assert/strict";
import { marketplaceFixture } from "./marketplace-fixture.mjs";
import { seedStaffQueueHistory } from "./marketplace-queue-fixture.mjs";
import { createMarketplaceHttp } from "../lib/marketplace/http-router.mjs";

async function fixture(t) {
  const f = await marketplaceFixture({ hostCount: 0 });
  t.after(() => f.db.close());
  seedStaffQueueHistory(f);
  let queries = 0;
  const prepare = f.db.prepare;
  f.db.prepare = (...args) => { queries++; return prepare(...args); };
  async function read(actor, resource, page) {
    const handle = createMarketplaceHttp({
      contextFor: async () => ({ db: f.db, service: f.service, actor, config: {}, clock: f.clock }),
      logger: () => {}, clock: f.clock,
    });
    const query = new URLSearchParams({ resource });
    if (page !== undefined) query.set("page", String(page));
    queries = 0;
    const response = await handle(new Request(`https://local.example/api/marketplace?${query}`));
    return { status: response.status, ...(await response.json()), queries };
  }
  return { ...f, read };
}

test("media and appeal queues keep tied timestamps stable and require stepped-up staff on every page", async t => {
  const f = await fixture(t);
  const basic = await f.user("ordinary-reviewer", ["host_reviewer"]);
  for (const name of ["intros", "photos", "appeals", "verifications"]) {
    const first = await f.read(f.reviewer, name);
    const next = await f.read(f.reviewer, name, 1);
    assert.equal(first.status, 200, name);
    assert.equal(first.data.length, 100);
    assert.equal(next.status, 200, name);
    assert.deepEqual(next.data.map(row => row.host_id), ["queue-100","queue-101","queue-102","queue-103"]);
    assert.equal(new Set([...first.data,...next.data].map(row => row.host_id)).size, 104);
    assert.doesNotMatch(JSON.stringify(next.data), /private-(?:key|path|hash|checksum)/);
    for (const page of [-1, 0.5, 10001, "bad"]) assert.equal((await f.read(f.reviewer, name, page)).status, 400);
    for (const actor of [basic, f.customer]) assert.equal((await f.read(actor, name, 1)).status, 403);
  }
});

test("host review pages show new submissions before approved history and preserve every record", async (t) => {
  const f = await fixture(t);
  const first = await f.read(f.reviewer, "applications");
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.slice(0, 3).map(row => row.user_id), ["queue-101", "queue-102", "queue-103"]);
  assert.equal(first.data.length, 100);
  const second = await f.read(f.reviewer, "applications", 1);
  assert.deepEqual(second.data.map(row => row.user_id), ["queue-097", "queue-098", "queue-099", "queue-100"]);
  assert.equal(new Set([...first.data, ...second.data].map(row => row.user_id)).size, 104);
  for (const page of [-1, 1.5, 10001, "bad"])
    assert.equal((await f.read(f.reviewer, "applications", page)).status, 400);
  assert.equal((await f.read(f.customer, "applications")).status, 403);
  const withoutMfa = await f.user("reviewer-without-mfa", ["host_reviewer"]);
  assert.equal((await f.read(withoutMfa, "applications")).status, 403);
});

test("privacy review pages prioritize unfinished requests and retain scoped active holds", async (t) => {
  const f = await fixture(t);
  const first = await f.read(f.admin, "privacy");
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.slice(0, 3).map(row => row.id), ["queue-101", "queue-102", "queue-103"]);
  assert.equal(first.data.length, 100);
  assert.equal(first.data[0].holds, 1);
  assert.deepEqual(first.data[0].holdsDetails, [{ id: "active-hold", scope: "SAFETY", created_at: f.clock() }]);
  assert.equal(JSON.stringify(first.data).includes("private-receipt"), false);
  assert.equal(JSON.stringify(first.data).includes("Private explanation"), false);
  const second = await f.read(f.admin, "privacy", 1);
  assert.deepEqual(second.data.map(row => row.id), ["queue-097", "queue-098", "queue-099", "queue-100"]);
  assert.equal(new Set([...first.data, ...second.data].map(row => row.id)).size, 104);
  for (const page of [-1, 1.5, 10001, "bad"])
    assert.equal((await f.read(f.admin, "privacy", page)).status, 400);
  assert.equal((await f.read(f.reviewer, "privacy")).status, 403);
  const withoutMfa = await f.user("admin-without-mfa", ["admin"]);
  assert.equal((await f.read(withoutMfa, "privacy")).status, 403);
});

test("privacy queue uses bounded query count independent of page size", async (t) => {
  const f = await fixture(t);
  const first = await f.read(f.admin, "privacy");
  const second = await f.read(f.admin, "privacy", 1);
  assert.equal(first.status, 200);
  assert(first.queries <= 8, `100 privacy requests needed ${first.queries} queries`);
  assert.equal(first.queries, second.queries);
  t.diagnostic(`Privacy queue used ${first.queries} queries for both full and partial pages.`);
});

test("administrators can reach older accounts, bookings and host availability without broadening safety access", async (t) => {
  const f = await fixture(t);
  const safety = await f.user("queue-safety", ["safety"], true);
  const noMfa = await f.user("queue-admin-no-mfa", ["admin"]);
  for (const [resource, table] of [["accounts", "mp_users"], ["booking-oversight", "mp_bookings"], ["availability", "mp_host_profiles"]]) {
    const first = await f.read(f.admin, resource);
    const second = await f.read(f.admin, resource, 1);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(first.data.length, 100);
    const expected = f.db.sqlite.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
    const ids = [...first.data, ...second.data].map(row => row.id);
    assert.equal(ids.length, expected);
    assert.equal(new Set(ids).size, expected);
    assert.deepEqual((await f.read(f.admin, resource, 2)).data, []);
    for (const page of [-1, 1.5, 10001])
      assert.equal((await f.read(f.admin, resource, page)).status, 400);
    assert.equal((await f.read(f.customer, resource)).status, 403);
    assert.equal((await f.read(noMfa, resource)).status, 403);
    if (resource === "accounts") assert.deepEqual((await f.read(safety, resource)).data, []);
    else assert.equal((await f.read(safety, resource)).status, 403);
  }
});
