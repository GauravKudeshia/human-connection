import test from "node:test";
import assert from "node:assert/strict";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { createBrowserAuth } from "../lib/marketplace/browser-auth.mjs";
import { sqliteD1 } from "./marketplace-db.mjs";
const start = 1_800_000_000_000;
const pair = await generateKeyPair("RS256");
const jwk = {
  ...(await exportJWK(pair.publicKey)),
  kid: "tenant",
  use: "sig",
  alg: "RS256",
};
async function fixture({ subject = "test-member", azp, emailVerified = true } = {}) {
  const db = sqliteD1();
  let now = start,
    nonce,
    challenge,
    tokenCalls = 0,
    wrongNonce = false;
  const config = {
    HC_MARKETPLACE_ENABLED: "true",
    MARKETPLACE_MODE: "staging",
    MARKETPLACE_DB: db,
    MARKETPLACE_APP_ORIGIN: "https://hc.example.test",
    MARKETPLACE_AUTH_ISSUER: "https://identity.example.test/",
    MARKETPLACE_AUTH_CLIENT_ID: "client",
    MARKETPLACE_AUTH_AUDIENCE: "api",
    MARKETPLACE_AUTH_JWKS_URL: "https://identity.example.test/jwks",
    MARKETPLACE_SESSION_SECRET: Buffer.alloc(32, 7).toString("base64"),
  };
  const fetcher = async (input, options = {}) => {
    const url = String(input);
    if (url.endsWith("/.well-known/openid-configuration"))
      return Response.json({
        issuer: config.MARKETPLACE_AUTH_ISSUER,
        authorization_endpoint: "https://identity.example.test/authorize",
        token_endpoint: "https://identity.example.test/token",
      });
    if (url.endsWith("/jwks")) return Response.json({ keys: [jwk] });
    assert.equal(url, "https://identity.example.test/token");
    tokenCalls++;
    const fields = options.body;
    const actual = Buffer.from(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(fields.get("code_verifier")),
      ),
    ).toString("base64url");
    assert.equal(actual, challenge);
    assert.equal(
      fields.get("redirect_uri"),
      "https://hc.example.test/api/marketplace/auth/callback",
    );
    const idToken = await new SignJWT({
      email_verified: emailVerified,
      azp,
      name: "Test member",
      nonce: wrongNonce ? "wrong" : nonce,
      amr: ["mfa"],
      auth_time: start / 1000,
    })
      .setProtectedHeader({ alg: "RS256", kid: "tenant" })
      .setIssuer(config.MARKETPLACE_AUTH_ISSUER)
      .setAudience("client")
      .setSubject(subject)
      .setExpirationTime(start / 1000 + 3600)
      .sign(pair.privateKey);
    return Response.json({
      id_token: idToken,
      access_token: "unused-test-access-token",
    });
  };
  const auth = createBrowserAuth(db, config, { fetcher, clock: () => now });
  async function login(query = "step_up=1", expectMfa = true) {
    const response = await auth.login(
      new Request(
        "https://hc.example.test/api/marketplace/auth/login?" + query,
      ),
    );
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("cache-control"), "no-store");
    const url = new URL(response.headers.get("location"));
    nonce = url.searchParams.get("nonce");
    challenge = url.searchParams.get("code_challenge");
    assert.equal(url.searchParams.get("max_age"), expectMfa ? "0" : null);
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    const cookie = response.headers.get("set-cookie").split(";")[0];
    return { state: url.searchParams.get("state"), cookie };
  }
  const callback = ({ state, cookie }) =>
    auth.callback(
      new Request(
        "https://hc.example.test/api/marketplace/auth/callback?code=test-code&state=" +
          state,
        { headers: { Cookie: cookie } },
      ),
    );
  return {
    db,
    auth,
    config,
    fetcher,
    login,
    callback,
    advance(ms) {
      now += ms;
    },
    wrongNonce() {
      wrongNonce = true;
    },
    calls: () => tokenCalls,
  };
}

test("staff verification guidance requires a signed, transaction-bound unverified email", async t => {
  for (const [emailVerified, wrongNonce, code] of [
    [false, false, "EMAIL_UNVERIFIED"],
    [false, true, "UNAUTHENTICATED"],
    ["true", false, "UNAUTHENTICATED"],
    [null, false, "UNAUTHENTICATED"],
  ]) {
    const f = await fixture({emailVerified});
    t.after(() => f.db.close());
    const tx = await f.login("workspace=staff");
    if (wrongNonce) f.wrongNonce();
    await assert.rejects(f.callback(tx), {status:401, code});
    await assert.rejects(f.callback(tx), {status:401, code:"UNAUTHENTICATED"});
    assert.equal(f.calls(), 1);
    assert.equal(f.db.sqlite.prepare("SELECT COUNT(*) n FROM mp_auth_sessions").get().n, 0);
  }
});

test("login rejects a mismatched authorized party or missing identity", async t => {
  for (const args of [{ subject: " " }, { azp: "another-application" }]) {
    const f = await fixture(args);
    t.after(() => f.db.close());
    const tx = await f.login();
    await assert.rejects(() => f.callback(tx), { status: 401 });
    assert.equal(f.db.sqlite.prepare("SELECT COUNT(*) n FROM mp_users").get().n, 0);
  }
});

test("ambiguous callback parameters and mismatched provider origins fail before token exchange", async t => {
  const f = await fixture();
  t.after(() => f.db.close());
  for (const suffix of ["&code=second","&state=second"]) {
    const { state, cookie } = await f.login();
    await assert.rejects(() => f.callback({ state: state + suffix, cookie }), { status: 401 });
  }
  assert.equal(f.calls(), 0);
  for (const field of ["authorization_endpoint","token_endpoint"]) {
    const auth = createBrowserAuth(f.db, f.config, {
      clock: () => start,
      fetcher: async (input) => Response.json({
        ...await (await f.fetcher(input)).json(), [field]: "https://unrelated.example.test/endpoint",
      }),
    });
    await assert.rejects(() => auth.login(new Request("https://hc.example.test/api/marketplace/auth/login")), { status: 503 });
  }
});

test("separate workspaces return only to fixed same-origin pages and staff requests MFA", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const host = await f.callback(await f.login("workspace=host&return_to=https://other.test/", false));
  assert.equal(host.headers.get("location"), "https://hc.example.test/host/login");
  const staff = await f.callback(await f.login("workspace=staff"));
  assert.equal(staff.headers.get("location"), "https://hc.example.test/admin/login");
  await assert.rejects(
    () =>
      f.auth.login(new Request("https://hc.example.test/api/marketplace/auth/login?workspace=//other.test")),
    { status: 400 },
  );
});
test("browser login uses PKCE and a single-use nonce, then issues an encrypted revocable HttpOnly session", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const tx = await f.login(),
    response = await f.callback(tx);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  const sessionCookie = response.headers
    .getSetCookie()
    .find((c) => c.startsWith("hc_beta_session="));
  assert.match(sessionCookie, /HttpOnly/);
  assert.match(sessionCookie, /Secure/);
  assert.match(sessionCookie, /SameSite=Lax/);
  assert.equal(sessionCookie.includes("test-member"), false);
  const request = new Request("https://hc.example.test/api/marketplace", {
    headers: { Cookie: sessionCookie.split(";")[0] },
  });
  assert.equal((await f.auth.identity(request)).subject, "test-member");
  assert.equal((await f.auth.identity(request)).stepUp, true);
  await assert.rejects(
    () => f.callback(tx),
    (e) => e.status === 401,
  );
  assert.equal(f.calls(), 1);
  f.advance(601000);
  assert.equal((await f.auth.identity(request)).stepUp, false);
  const logout = new Request(
    "https://hc.example.test/api/marketplace/auth/logout",
    {
      method: "POST",
      headers: { Cookie: sessionCookie, Origin: "https://hc.example.test" },
    },
  );
  const signedOut = await f.auth.logout(logout);
  assert.equal(signedOut.headers.get("referrer-policy"), "no-referrer");
  await assert.rejects(
    () => f.auth.identity(request),
    (e) => e.status === 401,
  );
});
test("sign-out cancels an unfinished login and clears both cookies", async t => {
  const f = await fixture();
  t.after(() => f.db.close());
  const pending = await f.login();
  const response = await f.auth.logout(new Request(f.config.MARKETPLACE_APP_ORIGIN+"/api/marketplace/auth/logout", {
    method: "POST", headers: { Cookie: pending.cookie, Origin: f.config.MARKETPLACE_APP_ORIGIN },
  }));
  assert.equal(response.headers.getSetCookie().filter(c => c.includes("Max-Age=0")).length, 2);
  await assert.rejects(() => f.callback(pending), { status: 401 });
  assert.equal(f.calls(), 0);
});

test("callback state, browser binding, nonce and expiry are checked before a session is granted", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  let tx = await f.login();
  await assert.rejects(
    () => f.callback({ ...tx, state: "wrong" }),
    (e) => e.status === 401,
  );
  assert.equal(f.calls(), 0);
  await assert.rejects(
    () => f.callback({ ...tx, cookie: "hc_beta_oauth=invalid" }),
    (e) => e.status === 401,
  );
  f.wrongNonce();
  await assert.rejects(
    () => f.callback(tx),
    (e) => e.status === 401,
  );
  tx = await f.login();
  f.advance(601000);
  await assert.rejects(
    () => f.callback(tx),
    (e) => e.status === 401,
  );
});
test("sign-out rejects a foreign origin and missing auth configuration fails closed", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  await assert.rejects(
    () =>
      f.auth.logout(
        new Request("https://hc.example.test/api/marketplace/auth/logout", {
          method: "POST",
          headers: { Origin: "https://other.example.test" },
        }),
      ),
    (e) => e.status === 403,
  );
  const auth = createBrowserAuth(f.db, {});
  await assert.rejects(
    () => auth.login(new Request("https://hc.example.test")),
    (e) => e.status === 503,
  );
});

test("identity discovery failures return a safe retryable error without creating a transaction", async t => {
  const f = await fixture();
  t.after(() => f.db.close());
  for (const fetcher of [
    async () => { throw Error("private upstream URL or credential"); },
    async () => { throw new DOMException("Timed out", "TimeoutError"); },
    async () => new Response("provider outage", { status: 503 }),
    async () => new Response("invalid JSON"),
    async () => Response.json(null),
  ]) {
    const auth = createBrowserAuth(f.db, f.config, { fetcher });
    await assert.rejects(auth.login(new Request("https://hc.example.test/api/marketplace/auth/login")), error => {
      assert.equal(error.status, 503);
      assert.equal(error.code, "AUTH_UNAVAILABLE");
      assert(!error.message.includes("private"));
      return true;
    });
  }
  assert.equal(f.db.sqlite.prepare("SELECT COUNT(*) n FROM mp_auth_transactions").get().n, 0);
});

test("malformed identity metadata fails closed with a configuration error", async t => {
  const f = await fixture();
  t.after(() => f.db.close());
  const request = new Request("https://hc.example.test/api/marketplace/auth/login");
  const invalidIssuer = createBrowserAuth(f.db, { ...f.config, MARKETPLACE_AUTH_ISSUER: "invalid" });
  await assert.rejects(invalidIssuer.login(request), { code: "AUTH_NOT_CONFIGURED", status: 503 });
  const invalidEndpoint = createBrowserAuth(f.db, f.config, { fetcher: async () => Response.json({ issuer: f.config.MARKETPLACE_AUTH_ISSUER, authorization_endpoint: "invalid" }) });
  await assert.rejects(invalidEndpoint.login(request), { code: "AUTH_NOT_CONFIGURED", status: 503 });
});

test("token provider outages create no session and consumed callbacks cannot be replayed", async t => {
  const f = await fixture();
  t.after(() => f.db.close());
  for (const tokenResponse of [
    async () => { throw Error("private upstream credentials"); },
    async () => new Response("unavailable", { status: 503 }),
    async () => new Response("rate limited", { status: 429 }),
    async () => new Response("invalid JSON"),
  ]) {
    const tx = await f.login();
    const auth = createBrowserAuth(f.db, f.config, { clock: () => start, fetcher: (url, options) => String(url).endsWith("/token") ? tokenResponse() : f.fetcher(url, options) });
    const request = new Request("https://hc.example.test/api/marketplace/auth/callback?code=test-code&state=" + tx.state, { headers: { Cookie: tx.cookie } });
    await assert.rejects(auth.callback(request), { code: "AUTH_UNAVAILABLE", status: 503 });
    await assert.rejects(auth.callback(request), { code: "UNAUTHENTICATED", status: 401 });
  }
  assert.equal(f.db.sqlite.prepare("SELECT COUNT(*) n FROM mp_auth_sessions").get().n, 0);
});
