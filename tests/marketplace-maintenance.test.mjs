import test from "node:test";
import assert from "node:assert/strict";
import { marketplaceFixture } from "./marketplace-fixture.mjs";
import { createMarketplaceHttp } from "../lib/marketplace/http-router.mjs";
import { createMaintenanceState, maintenanceStaleMs, maintenanceTaskNames } from "../lib/marketplace/maintenance-state.mjs";
import { runMarketplaceMaintenance } from "../lib/marketplace/maintenance.mjs";
import { healthResponse } from "../lib/health.mjs";

const enabled = f => ({ HC_MARKETPLACE_ENABLED: "true", MARKETPLACE_MODE: "staging", MARKETPLACE_DB: f.db });
async function fixture(t) {
  let now = 1800000000000;
  const f = await marketplaceFixture({ hostCount: 0, clock: () => now });
  t.after(() => f.db.close());
  return { ...f, advance: ms => { now += ms; } };
}
test("public liveness is cheap, method-scoped and never exposes readiness, credentials or bindings", async () => {
  const config = { MARKETPLACE_RELEASE: "abc123456789", MARKETPLACE_AUTH_CLIENT_SECRET: "private-value", MARKETPLACE_DB: { prepare() { throw Error("must not query"); } } };
  const get = healthResponse(new Request("https://local.example/healthz?key=private-value"), config);
  assert.equal(get.status, 200);
  assert.equal(get.headers.get("cache-control"), "no-store");
  assert.deepEqual(await get.json(), { status: "ok", service: "stay-a-sec", release: "abc123456789" });
  assert.equal(await healthResponse(new Request("https://local.example/healthz", { method: "HEAD" }), config).text(), "");
  assert.equal(healthResponse(new Request("https://local.example/healthz", { method: "POST" }), config).status, 405);
  assert.equal(healthResponse(new Request("https://local.example/beta"), config), null);
  assert.equal((await healthResponse(new Request("https://local.example/healthz"), { MARKETPLACE_RELEASE: "secret-value" }).json()).release, "unversioned");
});
test("maintenance preserves disabled and live-mode gates without reading storage", async () => {
  const db = { prepare() { throw Error("unexpected storage"); } };
  for (const config of [{}, { HC_MARKETPLACE_ENABLED: "false", MARKETPLACE_MODE: "staging", MARKETPLACE_DB: db }, { HC_MARKETPLACE_ENABLED: "true", MARKETPLACE_MODE: "production", MARKETPLACE_DB: db }])
    assert.deepEqual(await runMarketplaceMaintenance(config), { status: "DISABLED" });
});
test("actual scheduled services complete locally and persist bounded maintenance evidence", async t => {
  const f = await fixture(t), logs = [];
  const result = await runMarketplaceMaintenance(enabled(f), { clock: f.clock, logger: entry => logs.push(entry) });
  assert.equal(result.status, "PASSED");
  assert.deepEqual(result.failedTasks, []);
  const state = await createMaintenanceState(f.db, { clock: f.clock }).read();
  assert.equal(state.status, "PASSED");
  assert.equal(state.lastSuccessAt, f.clock());
  assert.equal(state.stale, false);
  f.advance(60000);
  await runMarketplaceMaintenance(enabled(f), { clock: f.clock, logger: () => {} });
  assert.equal(f.db.sqlite.prepare("SELECT COUNT(*) n FROM mp_maintenance_state").get().n, 1);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].event, "marketplace_maintenance");
});
test("one failed maintenance task does not stop the others or log the provider error", async t => {
  const f = await fixture(t), calls = [], logs = [];
  const taskOverrides = Object.fromEntries(maintenanceTaskNames.map(name => [name, async () => {
    calls.push(name);
    if (name === "session_expiry") throw Error("Bearer private-token customer@example.invalid");
  }]));
  await assert.rejects(runMarketplaceMaintenance(enabled(f), { clock: f.clock, logger: entry => logs.push(entry), taskOverrides }), /session_expiry/);
  assert(calls.includes("quota_pruning"));
  assert(!calls.includes("notification_delivery"));
  assert(!calls.includes("payment_reconciliation"));
  const state = await createMaintenanceState(f.db, { clock: f.clock }).read();
  assert.equal(state.status, "FAILED");
  assert.deepEqual(state.failedTasks, ["session_expiry"]);
  assert.equal(state.lastSuccessAt, null);
  assert(!JSON.stringify(logs).includes("private-token"));
  assert(!JSON.stringify(logs).includes("customer@"));
});
test("missing maintenance storage reports failure while necessary expiry tasks still run", async t => {
  const f = await fixture(t), calls = [];
  f.db.sqlite.exec("DROP TABLE mp_maintenance_state");
  const taskOverrides = Object.fromEntries(maintenanceTaskNames.map(name => [name, async () => calls.push(name)]));
  await assert.rejects(runMarketplaceMaintenance(enabled(f), { clock: f.clock, logger: () => {}, taskOverrides }), /maintenance_recording/);
  assert(calls.includes("session_expiry"));
  assert(calls.includes("quota_pruning"));
});
test("late maintenance completions cannot overwrite a newer run and stale evidence is visible", async t => {
  const f = await fixture(t), state = createMaintenanceState(f.db, { clock: f.clock });
  assert.equal((await state.read()).status, "NEVER_RUN");
  await state.start("older");
  f.advance(1000);
  await state.start("newer");
  await state.finish("newer", []);
  const success = f.clock();
  await state.finish("older", ["session_expiry"]);
  assert.equal((await state.read()).status, "PASSED");
  f.advance(1000);
  await state.start("failed");
  await state.finish("failed", ["privacy_requests"]);
  assert.equal((await state.read()).lastSuccessAt, success);
  f.advance(maintenanceStaleMs);
  assert.equal((await state.read()).stale, true);
});
test("operational readiness requires admin and recent MFA and never certifies a live launch", async t => {
  const f = await fixture(t);
  const noMfa = await f.user("health-no-mfa", ["admin"]);
  const config = { ...enabled(f), MARKETPLACE_APP_ORIGIN: "https://local.example", MARKETPLACE_AUTH_ISSUER: "https://identity.example.com/", MARKETPLACE_AUTH_JWKS_URL: "https://identity.example.com/jwks", MARKETPLACE_AUTH_CLIENT_ID: "local-client", MARKETPLACE_AUTH_CLIENT_SECRET: "private-client-secret", MARKETPLACE_SESSION_SECRET: Buffer.alloc(32, 1).toString("base64") };
  async function read(actor) {
    const handler = createMarketplaceHttp({ contextFor: async () => ({ db: f.db, service: f.service, actor, config, clock: f.clock }), logger: () => {}, clock: f.clock });
    const response = await handler(new Request("https://local.example/api/marketplace?resource=release-readiness"));
    return { status: response.status, body: await response.json() };
  }
  for (const actor of [f.customer, f.reviewer, noMfa]) assert.equal((await read(actor)).status, 403);
  const result = await read(f.admin);
  assert.equal(result.status, 200);
  assert.equal(result.body.data.productionReady, false);
  assert.equal(result.body.data.checks.find(c => c.id === "authentication").status, "CONFIGURED");
  assert.equal(result.body.data.checks.find(c => c.id === "payments").status, "NOT_IMPLEMENTED");
  assert.equal(result.body.data.checks.find(c => c.id === "maintenance").status, "STALE");
  assert(!JSON.stringify(result.body).includes("private-client-secret"));
  assert(!JSON.stringify(result.body).includes(config.MARKETPLACE_SESSION_SECRET));
  await runMarketplaceMaintenance(enabled(f), { clock: f.clock, logger: () => {} });
  assert.equal((await read(f.admin)).body.data.checks.find(c => c.id === "maintenance").status, "CURRENT");
  f.db.sqlite.exec("DROP TABLE mp_maintenance_state");
  const missing = await read(f.admin);
  assert.equal(missing.status, 200);
  assert.equal(missing.body.data.maintenance.status, "UNAVAILABLE");
});
