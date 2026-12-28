import test from "node:test";
import assert from "node:assert/strict";
import stepUp from "../scripts/auth0-beta-step-up.cjs";
import { sqliteD1 } from "./marketplace-db.mjs";
import { createMarketplace } from "../lib/marketplace/store.mjs";
import { createOperations } from "../lib/marketplace/operations.mjs";
import { acceptBeta, betaBoundary, invitations, isolatedBeta, membership, reserveInvitation, version } from "../lib/marketplace/beta-access.mjs";
import { createSafetyEmail, safetyEmailConfigured } from "../lib/marketplace/safety-email.mjs";
import { safetyDeliveryCheck } from "../lib/marketplace/readiness.mjs";
import { runMarketplaceMaintenance } from "../lib/marketplace/maintenance.mjs";

const now = 1800000000000, week = 7 * 86400000;
const config = {
  MARKETPLACE_MODE:"staging", MARKETPLACE_BETA_ACCESS:"invite",
  MARKETPLACE_BETA_OWNER_EMAIL:"owner@example.test", MARKETPLACE_SAFETY_EMAIL:"owner@example.test",
  MARKETPLACE_WALLET_SIMULATION:"true", DAILY_ALLOW_TEST_ROOMS:"false", MARKETPLACE_GUEST_INVITATIONS_ENABLED:"false",
};
const owner = {email:config.MARKETPLACE_BETA_OWNER_EMAIL, sub:"auth0|first", email_verified:true, amr:["mfa"], auth_time:now/1000};
const member = {email:"tester@example.test", sub:"auth0|guest", email_verified:true};
const consent = {adult:true, us:true, policyVersion:version};
function fixture(t) {
  const db=sqliteD1(), clock=()=>now;
  t.after(()=>db.close());
  return {db, config, service:createMarketplace(db,{clock}),clock};
}
async function admitted(t) {
  const f=fixture(t);
  const inviteId=await reserveInvitation(f.db,config,owner,"/admin/login",now);
  const identity={subject:owner.sub,stepUp:true,inviteId};
  await acceptBeta(f.db,f.service,identity,consent,now);
  return {...f,identity,actor:await f.service.provisionIdentity(identity)};
}

test("private boundary requires Cloudflare US metadata and the isolated beta cannot run with real rooms or transfers",()=>{
  const check=(path,country,options=config,headers={})=>betaBoundary({
    url:"https://example.test"+path,cf:{country},headers:new Headers({"cf-ipcountry":"US",...headers}),
  },options)?.status;
  for (const path of ["/api/marketplace","/api/marketplace/media","/api/marketplace/auth/callback","/api/marketplace/auth/accept","//api/marketplace/media","/api/%6darketplace/"]) {
    assert.equal(check(path,"CA"),403);
    assert.equal(check(path,undefined),403);
    assert.equal(check(path,"US"),undefined);
  }
  assert.equal(check("/api/marketplace/auth/session","CA",config,{cookie:"hc_beta_session=x"}),403);
  assert.equal(check("/api/marketplace/demo-guest","US"),403);
  assert.equal(check("/api/marketplace/auth/logout","CA"),undefined);
  assert.equal(check("/api/marketplace","US",{MARKETPLACE_MODE:"staging"}),503);
  assert.ok(isolatedBeta(config));
  for(const change of [{MARKETPLACE_MODE:"production"},{MARKETPLACE_WALLET_SIMULATION:"false"},{DAILY_ALLOW_TEST_ROOMS:"true"},
    {MARKETPLACE_ALLOW_TEST_TRANSFERS:"true"},{MARKETPLACE_GUEST_INVITATIONS_ENABLED:"true"},{MARKETPLACE_BETA_ACCESS:"open"}])
    assert.equal(isolatedBeta({...config,...change}),false);
});

test("Auth0 action challenges only explicit beta MFA requests and ignores other applications",async()=>{
  const requests=[];
  const api={multifactor:{enable:(...args)=>requests.push(args)}};
  const event={client:{client_id:"test"},secrets:{STAY_A_SEC_BETA_CLIENT_ID:"test"},
    transaction:{acr_values:["http://schemas.openid.net/pape/policies/2007/06/multi-factor"]}};
  for(const override of [{client:{client_id:"unrelated"}},{secrets:{}},{transaction:{}},{transaction:{acr_values:[]}}])
    await stepUp.onExecutePostLogin({...event,...override},api);
  assert.deepEqual(requests,[]);
  await stepUp.onExecutePostLogin(event,api);
  assert.deepEqual(requests,[["any",{allowRememberBrowser:false}]]);
});

test("only a verified native staff identity with recent MFA can activate the designated account",async t=>{
  const {db}=fixture(t);
  for (const override of [{email_verified:false},{email_verified:"true"},{amr:[]},{auth_time:now/1000-601},{sub:"social|first"}])
    await assert.rejects(reserveInvitation(db,config,{...owner,...override},"/admin/login",now),{status:403});
  await assert.rejects(reserveInvitation(db,config,owner,"/beta",now),{status:403});
  assert.equal(await db.prepare("SELECT * FROM mp_beta_access").first(),null);
  assert.equal(await reserveInvitation(db,config,owner,"/admin/login",now),"owner");
  await assert.rejects(reserveInvitation(db,config,{...owner,sub:"auth0|different"},"/admin/login",now),{status:403});
  await assert.rejects(membership(db,{...config,MARKETPLACE_BETA_OWNER_EMAIL:"another@example.test"},{sub:owner.sub,invitation:"owner"},now),{status:401});
});

test("consent replay cannot re-grant privileges, and step-up is required for invitation changes",async t=>{
  const f=await admitted(t);
  assert.deepEqual((await f.service.authorize(f.actor)).sort(),["admin","customer","safety"]);
  const stale=await f.service.provisionIdentity({...f.identity,stepUp:false});
  await assert.rejects(invitations({...f,actor:stale},"beta-invite",member),{code:"STEP_UP_REQUIRED"});
  await assert.rejects(invitations(f,"beta-revoke",{id:"owner"}),{status:400});
  f.db.sqlite.exec("DELETE FROM mp_user_roles WHERE role='admin'");
  await assert.rejects(acceptBeta(f.db,f.service,f.identity,consent,now+1),{status:409});
  await assert.rejects(invitations(f,"beta-invite",member),{status:403});
});

test("pending invitations are exact, hashed, deduplicated, pinned and expire after seven days",async t=>{
  const f=await admitted(t);
  const grant=await invitations(f,"beta-invite",{email:" Tester@Example.Test "});
  assert.equal((await invitations(f,"beta-invite",member)).id,grant.id);
  assert.equal(grant.expires_at,now+week);
  assert.equal(JSON.stringify(f.db.sqlite.prepare("SELECT * FROM mp_beta_access").all()).includes(member.email),false);
  const reserve=(claims,when=now)=>reserveInvitation(f.db,config,claims,"/beta",when);
  await assert.rejects(reserve({...member,email_verified:false}),{status:403});
  await assert.rejects(reserve({...member,email:"tester+1@example.test"}),{status:403});
  assert.equal(await reserve(member),grant.id);
  await assert.rejects(reserve({...member,sub:"auth0|other"}),{status:403});
  await assert.rejects(reserve(member,now+week),{status:403});
  await assert.rejects(membership(f.db,config,{sub:member.sub,invitation:grant.id},now+week),{status:401});
  const again=await invitations({...f,clock:()=>now+week},"beta-invite",member);
  assert.notEqual(again.id,grant.id);
  assert.equal(await reserve(member,now+week),again.id);
});

test("enrollment requires both attestations, a current policy, and an active account on every visit",async t=>{
  const f=await admitted(t);
  const {id}=await invitations(f,"beta-invite",member);
  await reserveInvitation(f.db,config,member,"/beta",now);
  const payload={sub:member.sub,invitation:id}, identity={subject:member.sub,inviteId:id};
  assert.ok((await membership(f.db,config,payload,now)).needsAcceptance);
  for(const override of [{adult:false},{us:"true"},{policyVersion:"old"}])
    await assert.rejects(acceptBeta(f.db,f.service,identity,{...consent,...override},now),{status:400});
  await acceptBeta(f.db,f.service,identity,consent,now);
  assert.equal((await membership(f.db,config,payload,now+week)).needsAcceptance,false);
  const actor=await f.service.provisionIdentity(identity);
  assert.deepEqual(await f.service.authorize(actor),["customer"]);
  for (const status of ["SUSPENDED","CLOSED"]) {
    f.db.sqlite.prepare("UPDATE mp_users SET status=? WHERE id=?").run(status,actor.id);
    await assert.rejects(membership(f.db,config,payload,now),{status:401});
  }
  const row=f.db.sqlite.prepare("SELECT * FROM mp_beta_access WHERE id=?").get(id);
  assert.ok(row.revoked_at);
  assert.equal(row.subject_hash,null);
  assert.equal(row.email_hash,null);
});

test("safety-only email dispatch excludes other users, non-safety and resolved cases and omits personal data",async t=>{
  const f=await admitted(t), sent=[];
  const settings={...config,NOTIFICATION_MODE:"safety-email",MARKETPLACE_ALERT_FROM:"alerts@example.test",
    MARKETPLACE_ALERT_EMAIL:{send:async msg=>{sent.push(msg);return {messageId:"receipt"};}}};
  assert.equal(safetyEmailConfigured(config),false);
  assert.throws(()=>createSafetyEmail({...settings,MARKETPLACE_SAFETY_EMAIL:"different@example.test"}));
  const other=await f.service.provisionIdentity({subject:"another-staff"});
  f.db.sqlite.prepare("INSERT INTO mp_user_roles VALUES(?,'safety')").run(other.id);
  const ops=createOperations(f.db,{clock:f.clock,notificationProvider:createSafetyEmail(settings)});
  const add=f.db.sqlite.prepare("INSERT INTO mp_operator_alerts VALUES(?,?,?,?,NULL)");
  add.run("urgent","urgent_case_backlog","private-case-reference",now);
  add.run("billing","payment_mismatch","private-payment",now);
  add.run("resolved","urgent_case_backlog","case-closed",now);
  await ops.refreshAlerts();
  f.db.sqlite.exec("UPDATE mp_operator_alerts SET resolved_at=123 WHERE id='resolved'");
  assert.equal((await ops.dispatch()).delivered,1);
  assert.equal((await ops.dispatch()).delivered,0);
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,owner.email);
  for (const secret of [other.id,f.actor.id,"private-case-reference","private-payment","case-closed"])
    assert.equal(JSON.stringify(sent).includes(secret),false);
  settings.MARKETPLACE_ALERT_EMAIL.send=async()=>({});
  add.run("new","urgent_case_backlog","pending",now);
  assert.equal((await ops.dispatch()).failed,1);
});

test("persistent safety delivery failure remains visible after retry exhaustion and clears on resolution", async t => {
  const f = await admitted(t);
  let time = now, attempts = 0;
  const clock = () => time;
  const check = async () => (await safetyDeliveryCheck(f.db, clock))[0];
  const settings = { ...config, HC_MARKETPLACE_ENABLED:"true", MARKETPLACE_DB:f.db,
    NOTIFICATION_MODE:"safety-email", MARKETPLACE_ALERT_FROM:"alerts@example.test",
    MARKETPLACE_ALERT_EMAIL:{send:async () => { attempts++; throw Error("private fixture"); }} };
  const logs = [];
  const run = () => runMarketplaceMaintenance(settings,{clock,logger:log=>logs.push(log)});
  assert.equal(await check(),"IDLE");
  f.db.sqlite.prepare("INSERT INTO mp_operator_alerts VALUES('a','urgent_case_backlog','private-case',?,NULL)").run(now);
  assert.equal(await check(),"PENDING");
  time += 300000;
  assert.equal(await check(),"OVERDUE");
  for (let i=1;i<=5;i++) {
    await assert.rejects(run,/notification_delivery/);
    assert.equal(await check(), i === 5 ? "FAILED" : "RETRYING");
    time += 61000;
  }
  await run();
  assert.equal(attempts,5);
  assert.equal(await check(),"FAILED");
  assert.doesNotMatch(JSON.stringify(logs),/private|@/);
  assert.equal(f.db.sqlite.prepare("SELECT count(*) AS n FROM mp_operator_alerts").get().n,1);
  f.db.sqlite.exec("UPDATE mp_operator_alerts SET resolved_at=1");
  assert.equal(await check(),"IDLE");
});
