// Exercise the compiled Worker without loading Wrangler credentials, staging data or provider secrets.
import assert from "node:assert/strict";
import { randomBytes, createHash, createHmac } from "node:crypto";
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
// Fixture-only policy. No external provider or remote database can be reached here.
const mf=makeWorker({
  MARKETPLACE_PRIVACY_PURGE_ENABLED:"true", MARKETPLACE_PRIVACY_REVIEWED_VERSION:"local-only",
  ...Object.fromEntries(["DELETION_DELAY","FINANCIAL_RETENTION","SAFETY_RETENTION","OPERATIONAL_RETENTION",
    "TELEMETRY_RETENTION","AUTHENTICATION_RETENTION"].map(k=>["MARKETPLACE_PRIVACY_"+k+"_DAYS","0"])),
});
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

// Simulate only a room provider's boundary. Signed POSTs go through the compiled
// webhook route, D1 and the attendance reconciler. No API requests or live rooms.
async function attendanceDrill(db,customer,host) {
  const second = now()-60;
  const room = "hc-test-attendance";
  const start = second*1000;
  await db.prepare(`INSERT INTO mp_bookings(id,customer_id,host_id,request_key,fingerprint,experience,duration,
    format,language,quote,amount_cents,currency,status,expires_at,created_at,updated_at)
    VALUES('attendance',?,?,'sample','sample','laugh',15,'video','en','{}',1000,'USD','READY',?,?,?)`)
    .bind(customer,host,start+180000,start,start).run();
  await db.prepare("INSERT INTO mp_video_rooms(booking_id,room_name,status,created_at,expires_at) VALUES('attendance',?,'READY',?,?)")
    .bind(room,start,start+1800000).run();
  const deliver = async (body,stamp=now(),expected=200) => {
    const raw=JSON.stringify(body);
    const signature=createHmac("sha256",Buffer.from(signingFixture,"base64")).update(stamp+"."+raw).digest("base64");
    return (await check(await send("/daily-webhook","",{method:"POST",body:raw,
      headers:{"content-type":"application/json","x-webhook-signature":signature,"x-webhook-timestamp":String(stamp)}}),expected)).json();
  };
  assert.equal((await deliver({test:"test"})).verified,true);
  await deliver({test:"test"},now()-600,400);
  const event=(user,session,joined,duration) => ({
    type:duration===undefined?"participant.joined":"participant.left",
    event_ts:now(),id:session+"-"+(duration??"start"),
    payload:{room,user_id:user,session_id:session,joined_at:second+joined,duration},
  });
  const leave = event(customer,"one",5,10);
  for (const e of [event(host,"host",0), leave, event(customer,"one",5), leave,
    event(customer,"two",25),event(customer,"two",25,15),event(host,"host",0,50)]) {
    assert.equal((await deliver(e)).received,true);
  }
  const stats=await db.prepare("SELECT started_at,overlap_ms FROM mp_session_timing WHERE booking_id='attendance'").first();
  assert.equal(stats.started_at,start+5000);
  assert.equal(stats.overlap_ms,25000);
  assert.equal((await db.prepare("SELECT count(*) n FROM mp_session_presence WHERE booking_id='attendance'").first()).n,3);
  console.log("Signed local attendance, expiry, duplicate, out-of-order leave and reconnect passed with 25 seconds of overlap.");
}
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
  const act = (person,action,payload) => send("",person.cookie,jsonPost({action,payload}));
  const post = async (person,action,payload) =>
    (await (await check(await act(person,action,payload))).json()).result;
  const read = async (person,resource) =>
    (await (await check(await send("?resource="+resource,person.cookie))).json()).data;
  const application = {displayName:"Test host",biography:"Fictional storyteller",adult:true,
    languages:["English"],formats:["video"],styles:["funny-stories"],interests:["Stories"],
    policyVersion:"beta-2026-11",trainingVersion:"beta-2026-11"};
  await check(await act(host,"host-submit",{...application,adult:false}),400);
  await post(host,"host-submit",application);
  assert.equal((await read(host,"application")).status,"SUBMITTED");
  await check(await act(host,"host-submit",application),409);
  await check(await send("?resource=applications",customer.cookie),403);
  assert.ok(hostAccess.id);
  const bytes = process.argv[2] ? await readFile(process.argv[2]) : Buffer.from("00000018667479706d703432", "hex");
  const upload = {
    method: "POST", headers: { "content-type":"application/json", "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ base64:bytes.toString("base64"), consent:true, durationSeconds:16,
      contentType:"video/mp4", transcript:"A simulated introduction.",
      captions:{language:"en",text:"WEBVTT\n\n00:00.000 --> 00:15.900\nA simulated introduction.\n"} }),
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
  const photoBody={kind:"photo",consent:true,altText:"Synthetic test square",
    base64:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg=="};
  const uploadPhoto = async () => (await (await check(await send("/media",host.cookie,jsonPost(photoBody)))).json()).result.photoId;
  const rejected = await uploadPhoto();
  await post(reviewer,"photo-review",{photoId:rejected,status:"REJECTED",reason:"Test resubmission"});
  const photoId = await uploadPhoto();
  const photoPath = "/media?kind=photo&id="+photoId;
  await check(await send(photoPath,customer.cookie),404);
  await check(await send(photoPath,reviewer.cookie));
  await post(reviewer,"photo-review",{photoId,status:"APPROVED",reason:"Test approval"});
  const decision={introId:id,decision:"APPROVED",reason:"Test approval",durationConfirmed:true};
  await check(await act(reviewer,"host-intro-review",decision),400);
  await post(reviewer,"host-intro-review",{...decision,captionsConfirmed:true});
  await check(await send(path,customer.cookie),403);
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
  const hostHealth = async () => (await read(reviewer,"release-readiness")).checks.find(c=>c.id==="beta_hosts").status;
  assert.equal(await hostHealth(),"REVIEWED");
  assert.equal(await db.prepare("SELECT * FROM mp_host_verifications").first(),null);
  console.log("Separate unpaid review, certification, language visibility and absence of payout eligibility passed.");
  assert.equal((await languages()).length,1);
  await post(customer,"customer-eligibility",{adult:true,us:true,accepted:true,policyVersion:"beta-2026-11"});
  const findHost = async () => (await read(customer,"hosts&experience=laugh&format=video&duration=15&language=en"))[0];
  const published = await findHost();
  assert.equal(published.betaReviewed,true);
  assert.equal(published.identityVerified,false);
  assert.equal(published.photo.id,photoId);
  assert.equal(published.intro.id,id);
  await check(await send(photoPath,customer.cookie));
  await check(await send(path,customer.cookie,range),206);
  const trackPath="/media?kind=captions&id="+id;
  assert.match(await (await check(await send(trackPath,customer.cookie))).text(),/WEBVTT/);
  await check(await act(customer,"withdraw-media",{kind:"photo",confirm:true,latestId:photoId}),409);
  for (const [kind,latestId] of [["photo",photoId],["intro",id]]) {
    const args={kind,latestId,confirm:true};
    assert.ok((await post(host,"withdraw-media",args)).changed>0);
    assert.equal((await post(host,"withdraw-media",args)).changed,0);
    assert.equal((await read(host,"my-"+kind+"s"))[0].status,"WITHDRAWN");
  }
  for (const person of [host,customer,reviewer]) {
    await check(await send(path,person.cookie,range),404);
    await check(await send(photoPath,person.cookie),404);
    await check(await send(trackPath,person.cookie),404);
  }
  assert.equal((await findHost()).intro,null);
  assert.equal((await findHost()).photo,null);
  assert.equal((await bucket.list()).objects.length,3);
  console.log("Application, independent rejection and approval, discovery, consent withdrawal and restricted media reads passed.");
  const localTime = hours => new Date(Date.now()+hours*3600000).toISOString().slice(0,16);
  await post(host,"schedule-block-save",{timeZone:"UTC",startsLocal:localTime(2),endsLocal:localTime(3)});
  const scheduled = "&experience=laugh&format=video&duration=15&language=en";
  const slot = (await read(customer,"schedule-slots"+scheduled)).slots[0];
  assert.equal(slot.hostId,host.id);
  const future = await read(customer,"scheduled-host-profile&id="+host.id+scheduled);
  assert.ok(future.betaReviewed && !future.identityVerified);
  const {reservation} = await post(customer,"schedule-reserve",{
    experience:"laugh",style:null,duration:15,format:"video",language:"en",
    slotId:slot.id,expectedPriceCents:slot.rateCents,expectedCurrency:slot.currency,
  });
  await post(customer,"schedule-cancel",{reservationId:reservation.id});
  console.log("Scheduled availability, profile, reservation without a style and cancellation passed.");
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
  assert.equal(await hostHealth(),"NO_HOSTS");
  assert.deepEqual(await languages(),[]);
  await check(await send("/auth/logout", customer.cookie,{method:"POST"}));
  await check(await send("?resource=me",customer.cookie),401);
  await signIn("Host","host",false,true);
  await issue(reviewer.cookie,"leaver@example.test");
  const leaver=await signIn("Leaver","host");
  await post(leaver,"host-submit",application);
  const heldPhoto=(await (await check(await send("/media",leaver.cookie,jsonPost(photoBody)))).json()).result.photoId;
  await check(await act(leaver,"privacy-request",{confirm:false}),400);
  const {requestId,receiptToken}=await post(leaver,"privacy-request",{confirm:true});
  const receipt=async()=> (await (await check(await send("/privacy-receipt","",jsonPost({receiptToken})))).json()).data;
  await check(await send("?resource=me",leaver.cookie),401);
  const hold=await post(reviewer,"privacy-hold",{action:"PLACE",requestId,scope:"ALL",reason:"Fixture hold"});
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
  assert.equal((await receipt()).status,"WAITING");
  assert.equal((await bucket.list()).objects.length,4);
  await post(reviewer,"privacy-hold",{action:"RELEASE",holdId:hold.holdId,requestId,reason:"Fixture release"});
  await worker.scheduled({cron:"* * * * *"});
  assert.equal((await receipt()).status,"COMPLETED");
  assert.equal((await bucket.list()).objects.length,3);
  const erased=await db.prepare("SELECT object_key,alt_text FROM mp_profile_photos WHERE id=?").bind(heldPhoto).first();
  assert.equal(erased.object_key,"erased/"+heldPhoto);
  assert.equal(erased.alt_text,"");
  assert.equal(listings,1);
  console.log("Closure, hold, release, receipt and scoped private R2 cleanup passed.");
  console.log("Sign-out, revocation, expiry cleanup and scheduled maintenance passed.");
  await attendanceDrill(db,customer.id,host.id);
} finally {
  await mf.dispose();
}
