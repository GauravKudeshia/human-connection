// Exercise the compiled Worker without loading Wrangler credentials, staging data or provider secrets.
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "node:http";
import { launchBrowser } from "./browser-launch.mjs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { unstable_splitSqlQuery as splitSql } from "wrangler";
import { SignJWT, generateKeyPair, exportJWK } from "jose";
import { marketplaceMigrations } from "../db/marketplace-migrations.mjs";
import { verifyOwnerMfa } from "./verify-owner-mfa.mjs";

const origin = "https://app.example.test";
const issuer = "https://identity.example.test/";
const pair = await generateKeyPair("RS256");
const key = { ...await exportJWK(pair.publicKey), kid: "test", use: "sig", alg: "RS256" };
const codes = new Map();
const now = () => Math.floor(Date.now()/1000);
const signingFixture = randomBytes(32).toString("base64");
let listings = 0;
async function provider(request) {
  if (request.url === "https://api.daily.co/v1/webhooks") {
    listings++;
    assert.equal(request.method, "GET");
    assert.equal(request.headers.get("authorization"), "Bearer synthetic-daily");
    return Response.json([{url:origin+"/api/marketplace/daily-webhook",state:"ACTIVE",
      failedCount:0,hmac:signingFixture,eventTypes:["participant.joined","participant.left"]}]);
  }
  if (request.url === issuer + ".well-known/openid-configuration")
    return Response.json({ issuer, authorization_endpoint: issuer+"authorize", token_endpoint: issuer+"token" });
  if (request.url === issuer + "jwks") return Response.json({ keys: [key] });
  if (request.url !== issuer+"token") return new Response(null, { status: 403 });
  const fields = new URLSearchParams(await request.text());
  const code = fields.get("code");
  const { nonce, challenge, sub, mfa, verified = true } = codes.get(code);
  codes.delete(code);
  assert.equal(createHash("sha256").update(fields.get("code_verifier")).digest("base64url"), challenge);
  assert.equal(fields.get("redirect_uri"), origin + "/api/marketplace/auth/callback");
  const token = await new SignJWT({
    email: sub.toLowerCase()+"@example.test", email_verified: verified, nonce, name: sub, amr: mfa ? ["mfa"] : ["pwd"], auth_time: now(),
  }).setProtectedHeader({ alg:"RS256", kid:"test" }).setIssuer(issuer).setAudience("fixture")
    .setSubject("auth0|"+sub).setIssuedAt().setExpirationTime(now()+1800).sign(pair.privateKey);
  return Response.json({ id_token: token });
}
const root = resolve("dist/server");
const chunks = (await readdir(root, { recursive: true })).filter(p => p.endsWith(".js") && p !== "index.js");
const makeWorker = (overrides={})=>new Miniflare(convertV4MiniflareOptions({
  modulesRoot: root, modules: ["index.js", ...chunks].map(p => ({ type: "ESModule", path: resolve(root,p) })),
  compatibilityDate: "2026-11-10", compatibilityFlags: ["nodejs_compat","fetch_redirect_error"],
  d1Databases: ["MARKETPLACE_DB"], r2Buckets: ["MARKETPLACE_MEDIA"],
  bindings: {
    MARKETPLACE_MODE: "staging", HC_MARKETPLACE_ENABLED: "true", MARKETPLACE_APP_ORIGIN: origin,
    MARKETPLACE_BETA_ACCESS:"invite", MARKETPLACE_BETA_OWNER_EMAIL:"reviewer@example.test", MARKETPLACE_SAFETY_EMAIL:"reviewer@example.test",
    DAILY_ALLOW_TEST_ROOMS:"false", MARKETPLACE_GUEST_INVITATIONS_ENABLED:"false",
    MARKETPLACE_RELEASE:"a".repeat(40), MARKETPLACE_CHECK_DAILY:"true",
    DAILY_API_KEY:"synthetic-daily", DAILY_WEBHOOK_SECRET:signingFixture,
    MARKETPLACE_AUTH_CLIENT_ID: "fixture", MARKETPLACE_AUTH_ISSUER: issuer, MARKETPLACE_AUTH_JWKS_URL: issuer+"jwks",
    MARKETPLACE_SESSION_SECRET: randomBytes(32).toString("base64"), MARKETPLACE_WALLET_SIMULATION: "true",
    ...overrides,
  },
  outboundService: provider,
}));
async function migrate(worker) {
  const db = await worker.getD1Database("MARKETPLACE_DB");
  for (const file of marketplaceMigrations) {
    const statements = splitSql(await readFile("db/"+file,"utf8")).filter(s => s.trim());
    if (statements.length) await db.batch(statements.map(sql => db.prepare(sql)));
  }
  return db;
}
await verifyOwnerMfa({makeWorker,migrate,origin,codes});
const mf=makeWorker();
const endpoint = "/api/marketplace";
const send = (path, cookie = "", init = {}) => mf.dispatchFetch(origin + endpoint + path, {
  redirect: "manual", cf: { country: "US" }, ...init, headers: { cookie, origin, ...init.headers },
});
async function check(response, expected = 200) {
  if (response.status !== expected) {
    let code;
    try { code = (await response.json()).error?.code; } catch { /* HTML failure */ }
    assert.fail("Expected " + expected + ", received " + response.status + " " + (code || "unexpected response"));
  }
  return response;
}
// Optional local decoder check with a supplied synthetic MP4. No real uploads.
async function verifyPlayback(cookie, path) {
  const browser = await launchBrowser();
  const statuses = [];
  const server = createServer(async (req, res) => {
    if (req.url === "/") {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end('<video muted controls playsinline preload="auto" src="/test.mp4"></video>');
    }
    if (req.url !== "/test.mp4") return res.writeHead(404).end();
    try {
      const headers = req.headers.range ? { range: req.headers.range } : {};
      const response = await send(path, cookie, { headers });
      statuses.push(response.status);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch { res.destroy(); }
  });
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    await page.goto("http://127.0.0.1:"+server.address().port);
    const video = page.locator("video");
    await page.waitForFunction(() => document.querySelector("video").readyState >= 2);
    await video.evaluate(async element => {
      element.muted = true;
      element.currentTime = 8;
      await element.play();
    });
    await page.waitForFunction(() => document.querySelector("video").currentTime > 8.25);
    assert.ok(statuses.includes(206), "expected at least one real browser range read");
    console.log("MP4 playback and seeking passed in", browser.browserType().name());
  } finally {
    server.closeAllConnections();
    server.close();
    await browser.close();
  }
}

const jsonPost = body => ({ method:"POST", headers: { "content-type":"application/json", "idempotency-key":crypto.randomUUID() }, body:JSON.stringify(body) });
async function issue(cookie, email) {
  return (await (await check(await send("",cookie,jsonPost({action:"beta-invite",payload:{email}})))).json()).result;
}
async function signIn(sub, workspace, mfa = false, denied = false) {
  const login = await check(await send("/auth/login?workspace="+workspace),302);
  const params = new URL(login.headers.get("location")).searchParams;
  const code = crypto.randomUUID();
  codes.set(code, { sub, mfa, challenge: params.get("code_challenge"), nonce: params.get("nonce") });
  const callback = "/auth/callback?code="+code+"&state="+params.get("state");
  const transaction = login.headers.get("set-cookie").split(";")[0];
  if (denied) return check(await send(callback,transaction),403);
  const result = await check(await send(callback, transaction),302);
  await check(await send(callback, transaction),401);
  const session = result.headers.getSetCookie().find(c => c.startsWith("hc_beta_session="));
  for (const attr of ["HttpOnly", "Secure", "SameSite=Lax"]) assert.ok(session.includes(attr));
  const cookie = session.split(";")[0];
  await check(await send("?resource=me",cookie),403);
  const sessionData = await (await check(await send("/auth/session",cookie))).json();
  assert.equal(sessionData.needsAcceptance,true);
  await check(await send("/auth/accept",cookie,jsonPost({adult:false,us:true,policyVersion:sessionData.publicConfig.betaPolicy})),400);
  await check(await send("/auth/accept",cookie,jsonPost({adult:true,us:true,policyVersion:sessionData.publicConfig.betaPolicy})));
  const me = await (await check(await send("?resource=me", cookie))).json();
  assert.ok(me.data.id);
  return { cookie, id: me.data.id };
}
try {
  const db = await migrate(mf);
  console.log("Migrated disposable D1 with all", marketplaceMigrations.length, "migrations.");
  const cancel = await check(await send("/auth/callback?error=access_denied", "", { headers: { accept: "text/html" } }),401);
  assert.match(await cancel.text(), /Return to Stay a Sec/);
  await signIn("Outsider","customer",false,true);
  await signIn("Reviewer","staff",false,true);
  const reviewer = await signIn("Reviewer", "staff", true);
  const hostAccess = await issue(reviewer.cookie,"host@example.test");
  await issue(reviewer.cookie,"customer@example.test");
  const host = await signIn("Host", "host");
  const customer = await signIn("Customer", "customer");
  await check(await send("?resource=me",customer.cookie,{cf:{country:"CA"},headers:{"cf-ipcountry":"US"}}),403);
  await check(await send("/auth/session",customer.cookie,{cf:{country:"CA"}}),403);
  await check(await send("?resource=beta-invites",customer.cookie),403);
  await check(await send("?resource=beta-invites",reviewer.cookie));
  console.log("Invitation, MFA, age, country and role checks passed.");
  console.log("Local OIDC with PKCE, signed tokens, replay rejection and role-specific sessions passed.");
  await db.prepare(`INSERT INTO mp_host_profiles(user_id,display_name,biography,languages,formats,styles,status,policy_version,training_version,created_at,updated_at)
    VALUES(?,'Host','Test','["en"]','["video"]','[]','SUBMITTED','beta-2026-11','beta-2026-11',?,?)`).bind(host.id,Date.now(),Date.now()).run();
  assert.ok(hostAccess.id);
  const bytes = process.argv[2] ? await readFile(process.argv[2]) : Buffer.from("00000018667479706d703432", "hex");
  const upload = {
    method: "POST", headers: { "content-type":"application/json", "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ base64:bytes.toString("base64"), consent:true, durationSeconds:16,
      contentType:"video/mp4", transcript:"A simulated introduction." }),
  };
  const id = (await (await check(await send("/media",host.cookie,upload))).json()).result.introId;
  assert.ok(id);
  const path = "/media?id="+id;
  assert.equal((await (await check(await send("/media",host.cookie,upload))).json()).result.introId,id);
  const range = { headers: { range:"bytes=0-1" } };
  await check(await send(path,"",range),401);
  await check(await send(path,customer.cookie,range),403);
  const initial = await check(await send(path,reviewer.cookie,range),206);
  assert.equal(initial.headers.get("content-range"),"bytes 0-1/"+bytes.length);
  assert.deepEqual(Buffer.from(await initial.arrayBuffer()),bytes.subarray(0,2));
  const full = await check(await send(path, host.cookie));
  assert.deepEqual(Buffer.from(await full.arrayBuffer()),bytes);
  await check(await send(path,host.cookie,{headers:{range:"bytes="+bytes.length+"-"}}),416);
  const bucket = await mf.getR2Bucket("MARKETPLACE_MEDIA");
  assert.equal((await bucket.list()).objects.length,1);
  console.log("Private R2 upload, replay, viewer restrictions, range and full reads passed for", bytes.length, "bytes.");
  if (process.argv[2]) await verifyPlayback(reviewer.cookie, path);
  await Promise.all(Array.from({ length: 12 }, async (_, index) => {
    const actor = [reviewer,customer,host][index%3];
    const result = await send(path,actor.cookie,range);
    await check(result, actor === customer ? 403 : 206);
    if (actor !== customer) assert.deepEqual(Buffer.from(await result.arrayBuffer()),bytes.subarray(0,2));
    else await result.body?.cancel();
  }));
  console.log("Concurrent media checks passed across three isolated identities.");
  const act = (person,action,payload) => send("",person.cookie,jsonPost({action,payload}));
  const applications = (await (await check(await send("?resource=applications",reviewer.cookie))).json()).data;
  assert.equal(applications[0].beta_only,1);
  const approval = {hostId:host.id, status:"APPROVED",reason:"Synthetic independent review",version:applications[0].updated_at};
  await check(await act(reviewer,"host-review",approval),400);
  approval.betaConfirmed=true;
  await check(await act(customer,"host-review",approval),403);
  await check(await act(reviewer,"host-review",approval));
  await check(await act(reviewer,"host-review",approval),409);
  const languages = async () => (await (await check(await send("?resource=languages&experience=laugh&format=video",customer.cookie))).json()).data;
  assert.deepEqual(await languages(),[]);
  await check(await act(reviewer,"certify",{hostId:host.id,experience:"laugh",status:"APPROVED",rubric:"Synthetic",expiresAt:Date.now()+86400000}));
  await check(await act(host,"heartbeat",{available:true}));
  assert.equal((await languages())[0]?.availableNow,true);
  assert.equal(await db.prepare("SELECT * FROM mp_host_verifications").first(),null);
  console.log("Separate unpaid review, certification, language visibility and absence of payout eligibility passed.");
  assert.equal((await languages()).length,1);
  const post = async (person,action,payload) =>
    (await (await check(await act(person,action,payload))).json()).result;
  await post(customer,"customer-eligibility",{adult:true,us:true,accepted:true,policyVersion:"beta-2026-11"});
  const {booking}=await post(customer,"reserve",{experience:"laugh",style:null,duration:15,format:"video",language:"en",hostId:host.id});
  const bookingId=booking.id;
  await post(host,"accept",{bookingId});
  await post(customer,"wallet-fund",{cents:500});
  await post(customer,"wallet-start",{bookingId});
  for (const participant of [host,customer]) await post(participant,"wallet-presence",{bookingId,connected:true});
  await post(host,"activity",{bookingId,operation:"select",activityId:"laugh-banter",revision:0});
  const readCard = async person=>(await (await check(await send("?resource=activity&id="+bookingId,person.cookie))).json()).data;
  await post(customer,"activity",{bookingId,operation:"pick",choice:1,revision:1});
  assert.deepEqual((await readCard(host)).turn,{own:null,other:null});
  await post(host,"activity",{bookingId,operation:"pick",choice:0,revision:1});
  assert.deepEqual((await readCard(customer)).turn,{own:1,other:0});
  await check(await send("?resource=activity&id="+bookingId,reviewer.cookie),404);
  await post(host,"wallet-end",{bookingId});
  assert.equal((await readCard(customer)).turn,undefined);
  console.log("Invited participants booked, played a private paired round and ended the simulated conversation.");
  await check(await send("",reviewer.cookie,jsonPost({action:"beta-revoke",payload:{id:hostAccess.id}})));
  await check(await send(path,host.cookie),401);
  assert.equal(await db.prepare("SELECT * FROM mp_beta_host_checks").first(),null);
  assert.deepEqual(await languages(),[]);
  await check(await send("/auth/logout", customer.cookie,{method:"POST"}));
  await check(await send("?resource=me",customer.cookie),401);
  await signIn("Host","host",false,true);
  const pending = await issue(reviewer.cookie,"pending@example.test");
  await db.prepare("UPDATE mp_beta_access SET expires_at=1 WHERE id=?").bind(pending.id).run();
  const worker = await mf.getWorker();
  await worker.scheduled({cron:"* * * * *"});
  const daily = await db.prepare("SELECT result FROM mp_beta_provider_check WHERE provider='daily'").first();
  assert.equal(daily?.result,"MATCHED");
  assert.equal(listings,1);
  console.log("Scheduled read-only webhook check passed against the local fixture.");
  assert.equal((await db.prepare("SELECT status FROM mp_maintenance_state WHERE name='marketplace'").first()).status,"PASSED");
  const expired = await db.prepare("SELECT email_hash,revoked_at FROM mp_beta_access WHERE id=?").bind(pending.id).first();
  assert.ok(expired.revoked_at);
  assert.equal(expired.email_hash,null);
  console.log("Sign-out, revocation, expiry cleanup and scheduled maintenance passed.");
} finally {
  await mf.dispose();
}
