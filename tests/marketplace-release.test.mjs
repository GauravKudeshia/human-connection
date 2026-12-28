import test from "node:test";
import assert from "node:assert/strict";
import { validateStagingRelease } from "../lib/staging-release.mjs";
import { checkDeployment } from "../lib/deployment-smoke.mjs";
import { healthResponse } from "../lib/health.mjs";
import { stagingDemoRedirect } from "../lib/public-demo.mjs";

const release = "abc123456789";
const secrets = ["MARKETPLACE_SESSION_SECRET", "MARKETPLACE_AUTH_CLIENT_SECRET"];
function config() {
  return {
    name: "human-connection-staging", main: "dist/server/index.js", keep_vars: true,
    compatibility_date:"2026-11-10", compatibility_flags:["nodejs_compat","fetch_redirect_error"],
    assets: { directory: "dist/client", run_worker_first: ["/", "/signin-with-chatgpt", "/healthz", "/api/*"] },
    d1_databases: [{ binding: "MARKETPLACE_DB", database_name: "hc-staging", database_id: "abcdef12-abcd-abcd-abcd-abcdef123456" }],
    r2_buckets: [{ binding: "MARKETPLACE_MEDIA", bucket_name: "hc-staging-introductions" }],
    triggers: { crons: ["* * * * *"] },
    observability: { enabled: true, head_sampling_rate: 0.1, redact_query_string: true, logs: { invocation_logs: false } },
    vars: { HC_MARKETPLACE_ENABLED: "true", MARKETPLACE_MODE: "staging", MARKETPLACE_WALLET_SIMULATION: "true", MARKETPLACE_RELEASE: release,
      MARKETPLACE_BETA_ACCESS:"invite", MARKETPLACE_BETA_OWNER_EMAIL:"owner@example.test", MARKETPLACE_SAFETY_EMAIL:"safety@example.test",
      DAILY_ALLOW_TEST_ROOMS:"false", MARKETPLACE_GUEST_INVITATIONS_ENABLED:"false",
      MARKETPLACE_APP_ORIGIN: "https://app.example.com", MARKETPLACE_AUTH_ISSUER: "https://identity.example.com/", MARKETPLACE_AUTH_JWKS_URL: "https://identity.example.com/jwks", MARKETPLACE_AUTH_CLIENT_ID: "test-client" },
  };
}
const validate = value => validateStagingRelease(value, { secretNames: secrets });
test("a dedicated encrypted key is mandatory for owner TOTP and never allowed in public vars",()=>{
  const candidate=config();
  const options={secretNames:[...secrets,"MARKETPLACE_OWNER_MFA"]};
  assert.equal(validateStagingRelease(candidate,options).ok,false);
  candidate.vars.MARKETPLACE_STAFF_MFA="totp";
  assert.equal(validate(candidate).ok,false);
  assert.equal(validateStagingRelease(candidate,options).ok,true);
  candidate.vars.MARKETPLACE_OWNER_MFA="private-test-only";
  assert.equal(validateStagingRelease(candidate,options).ok,false);
});
test("provider redirect rejection works on the pinned runtime or a compatible later date", () => {
  const candidate = config();
  candidate.compatibility_flags = ["nodejs_compat"];
  assert.ok(validate(candidate).failures.some(f=>f.code==="REDIRECT_MODE"));
  candidate.compatibility_date = "2026-12-22";
  assert.equal(validate(candidate).ok,true);
  candidate.compatibility_flags.push("no_fetch_redirect_error");
  assert.equal(validate(candidate).ok,false);
});
test("release check accepts an explicit staged candidate without calling it production ready", () => {
  assert.deepEqual(validate(config()), { ok: true, target: "staging", productionReady: false, failures: [] });
});
test("release check rejects live profiles, generated demo bindings and incomplete routes/jobs", () => {
  for (const change of [
    c => { c.name = "human-connection-production"; }, c => { c.vars.MARKETPLACE_MODE = "production"; },
    c => { c.vars.MARKETPLACE_WALLET_SIMULATION = "false"; }, c => { c.vars.MARKETPLACE_ALLOW_TEST_TRANSFERS = "true"; },
    c => { c.d1_databases[0].binding = "DB"; }, c => { c.d1_databases[0].database_id = "11111111-1111-4111-8111-111111111111"; },
    c => { c.r2_buckets = []; }, c => { delete c.triggers; }, c => { c.assets.run_worker_first = ["/api/*"]; },
    c => { c.vars.MARKETPLACE_APP_ORIGIN = "https://user:password@example.com"; }, c => { c.vars.MARKETPLACE_AUTH_ISSUER = "https://example.invalid"; },
    c => { c.keep_vars = false; }, c => { c.observability.redact_query_string = false; },
  ]) { const candidate = config(); change(candidate); assert.equal(validate(candidate).ok, false); }
});
test("release diagnostics expose missing secret names, never supplied secret values", () => {
  const candidate = config(); candidate.vars.MARKETPLACE_SESSION_SECRET = "do-not-print-this";
  const result = validateStagingRelease(candidate);
  assert(result.failures.some(f => f.code === "PLAINTEXT_SECRET"));
  assert.equal(result.failures.filter(f => f.code === "MISSING_SECRET").length, 2);
  assert(!JSON.stringify(result).includes("do-not-print-this"));
});
function smokeFixture({ deployedRelease = release, publicStaff = false, wrongRedirect = false, staleStaff = false } = {}) {
  return async (input, options) => {
    const request = new Request(input, options), url = new URL(input);
    const health = healthResponse(request, { MARKETPLACE_RELEASE: deployedRelease });
    if (health) return health;
    const redirect = stagingDemoRedirect(request, "staging");
    if (redirect) return wrongRedirect ? new Response(null, { status: 302, headers: { location: "https://evil.invalid", "cache-control": "no-store" } }) : redirect;
    if (["/beta", "/host/login", "/admin/login"].includes(url.pathname))
      return new Response("<!doctype html><title>Fixture</title>", { headers: {
        "content-type": "text/html", "content-security-policy": "frame-ancestors 'none'",
        "cache-control": "private, no-store", "referrer-policy": "no-referrer", "x-frame-options": "DENY",
      } });
    if (url.pathname === "/api/marketplace/auth/callback" && request.headers.get("accept") === "text/html")
      return new Response('<a href="/beta">Return</a>', { status: 401, headers: {
        "content-type": "text/html", "referrer-policy": "no-referrer",
      } });
    if (url.pathname === "/api/marketplace/auth/session") return Response.json({ configured: true, authenticated: false, user: null, publicConfig: { walletSimulation: true, inviteOnly: true, guestInvitationsEnabled:false, betaPolicy:"private-us-adult-v1" } }, { headers: { "cache-control": "no-store" } });
    if (url.pathname === "/api/marketplace/auth/login") return new Response(null, { status: 302, headers: {
      location: "https://identity.example.com/authorize?" + new URLSearchParams({ response_type: "code", code_challenge_method: "S256", ...(url.searchParams.get("workspace")==="staff" && !staleStaff ? {prompt:"login",max_age:"0"} : {}), redirect_uri: url.origin + "/api/marketplace/auth/callback", state: "private-state", nonce: "private-nonce" }),
      "set-cookie": "hc_beta_oauth=private-cookie; HttpOnly; Secure; SameSite=Lax",
    } });
    return Response.json({ privateRecord: "must-never-appear-in-report" }, { status: publicStaff ? 200 : 401, headers: { "cache-control": "no-store" } });
  };
}
test("deployment smoke checks actual status, release, redirect and anonymous boundaries with redacted output", async () => {
  const result = await checkDeployment({ origin: "https://app.example.com", release, authStart: true, fetcher: smokeFixture() });
  assert.equal(result.passed, true);
  assert.equal(result.productionReady, false);
  assert.equal(result.checks.length, 19);
  const stale = await checkDeployment({origin:"https://app.example.com",release,authStart:true,fetcher:smokeFixture({staleStaff:true})});
  assert.deepEqual(stale.checks.filter(c => !c.passed).map(c=>c.name),["staff sign-in start"]);
  assert(!JSON.stringify(result).includes("private-"));
  assert(!JSON.stringify(result).includes("must-never-appear"));
});
test("deployment smoke fails on old artifacts, open redirects or publicly exposed staff APIs", async () => {
  for (const options of [{ deployedRelease: "def123456789" }, { wrongRedirect: true }, { publicStaff: true }]) {
    const result = await checkDeployment({ origin: "https://app.example.com", release, fetcher: smokeFixture(options) });
    assert.equal(result.passed, false);
  }
  for (const origin of ["http://app.example.com", "https://user:password@app.example.com", "https://app.example.com/path", "https://app.example.com/?token=private"]) {
    await assert.rejects(checkDeployment({ origin, release, fetcher: () => { throw Error("must not run"); } }));
  }
});
