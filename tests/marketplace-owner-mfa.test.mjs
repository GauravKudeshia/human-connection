import test from "node:test";
import assert from "node:assert/strict";
import { sqliteD1 } from "./marketplace-db.mjs";
import { ownerMaterial } from "../scripts/owner-mfa-material.mjs";
import { ownerChallenge } from "../lib/marketplace/owner-mfa.mjs";
import { reserveInvitation, membership } from "../lib/marketplace/beta-access.mjs";
import { factorForm, factorPage } from "../lib/marketplace/mfa-page.mjs";

const start=1800000000000;
const email="owner@example.test",origin="https://app.example.test";
function fixture(t) {
  const db=sqliteD1();
  t.after(()=>db.close());
  const {code,binding}=ownerMaterial(email,origin,start);
  const config={MARKETPLACE_MODE:"staging",MARKETPLACE_BETA_ACCESS:"invite",MARKETPLACE_STAFF_MFA:"totp",
    MARKETPLACE_OWNER_MFA:binding,MARKETPLACE_APP_ORIGIN:origin,MARKETPLACE_BETA_OWNER_EMAIL:email};
  const claims={email,sub:"auth0|owner",email_verified:true,exp:start/1000+3600,auth_time:start/1000};
  const flow=(id="first",now=start,changes={})=>ownerChallenge(db,config,{...claims,...changes},id,now);
  const snapshot=()=>db.sqlite.prepare("SELECT * FROM mp_owner_mfa").get();
  async function pair() {
    const f=await flow();
    await f.begin();
    await f.verify("setup",code);
    const {otp}=await f.state();
    const result=await f.verify("verify",otp.generate({timestamp:start}));
    return {otp,...result};
  }
  return {db,config,claims,code,flow,snapshot,pair};
}

test("verified native login, matching deployment and fresh authentication are mandatory",async t=>{
  const {flow,config}=fixture(t);
  for(const changes of [{sub:"google-oauth2|abc"},{email:"other@example.test"},{email_verified:false},
    {auth_time:0},{auth_time:start/1000+40},{auth_time:undefined},{exp:start/1000}])
    await assert.rejects(flow("attempt",start,changes),{status:403});
  for(const [k,v] of Object.entries({MARKETPLACE_OWNER_MFA:null,MARKETPLACE_BETA_OWNER_EMAIL:"other@example.test",
    MARKETPLACE_APP_ORIGIN:"https://other.example.test",MARKETPLACE_MODE:"production",MARKETPLACE_STAFF_MFA:null})){
    const prev=config[k];config[k]=v;
    await assert.rejects(flow(),{status:503});config[k]=prev;
  }
});
test("no factor, provider MFA claim or partial enrollment can grant local staff access",async t=>{
  const {db,config,flow,code,claims,snapshot}=fixture(t);
  const f=await flow();
  await f.begin();
  await assert.rejects(reserveInvitation(db,config,{...claims,amr:["mfa"]},"/admin/login",start),{status:403});
  const first=await (factorPage(await f.state(),"csrf")).text();
  assert.ok(!first.includes("<svg") && !first.includes(code));
  await assert.rejects(f.verify("setup","wrong"),{status:400});
  await f.verify("setup",code);
  const paired=await f.state();
  assert.ok(!JSON.stringify(snapshot()).includes(paired.otp.secret.base32));
  assert.ok(!config.MARKETPLACE_OWNER_MFA.includes(code));
  await assert.rejects(f.verify("verify","wrong"),{status:400});
  assert.equal(snapshot().generation,null);
  await f.cancel();
  await assert.rejects(f.state(),{status:401});
  assert.equal(snapshot().pending_cipher,null);
});
test("a QR confirmation has a single winner, and the next login cannot reuse its code",async t=>{
  const {db,flow,code,claims,config,snapshot}=fixture(t);
  const f=await flow();
  await f.begin();
  await f.verify("setup",code);
  const {otp}=await f.state();
  const value=otp.generate({timestamp:start});
  const results=await Promise.allSettled([f.verify("verify",value),f.verify("verify",value)]);
  const winners=results.filter(r=>r.status==="fulfilled");
  assert.equal(winners.length,1);
  const {generation,codes}=winners[0].value;
  assert.equal(new Set(codes).size,6);
  assert.ok(![otp.secret.base32,...codes].some(x=>JSON.stringify(snapshot()).includes(x)));
  assert.equal(await reserveInvitation(db,config,claims,"/admin/login",start,generation),"owner");
  const login=await flow("again");
  await login.begin();
  assert.equal((await login.state()).stage,"verify");
  await assert.rejects(login.verify("setup",code),{status:400});
  await assert.rejects(login.verify("verify",value),{status:400});
  const later=await flow("again",start+60000);
  const second=await later.verify("verify",otp.generate({timestamp:start+60000}));
  assert.equal(second.generation,generation);
  assert.equal(second.codes.length,0);
  await assert.rejects(later.state(),{status:401});
});
test("throttle persists across new logins and resets after the window",async t=>{
  const {flow,code}=fixture(t);
  for (let i=0;i<6;i++) {
    const f=await flow("try"+i);
    await f.begin();
    await assert.rejects(f.verify("setup","wrong"),{status:400});
  }
  const limited=await flow();
  await limited.begin();
  await assert.rejects(limited.verify("setup",code),{status:429});
  const later=await flow("later",start+301000,{auth_time:start/1000+301});
  await later.begin();
  await later.verify("setup",code);
  assert.equal((await later.state()).stage,"pair");
});
test("setup expires, challenges cannot be crossed or resumed after cancellation",async t=>{
  const {config,flow,code}=fixture(t);
  const first=await flow();
  await first.begin();
  const second=await flow("other");
  await second.begin();
  await assert.rejects(first.state(),{status:401});
  const expired=await flow("other",start+300000);
  await assert.rejects(expired.state(),{status:401});
  config.MARKETPLACE_OWNER_MFA=JSON.stringify({...JSON.parse(config.MARKETPLACE_OWNER_MFA),until:start-1});
  const stale=await flow();
  await stale.begin();
  await assert.rejects(stale.state(),{status:410});
  await assert.rejects(stale.verify("setup",code),{status:410});
});
test("recovery needs a fresh phone code and invalidates old sessions, keys and backups",async t=>{
  const {flow,pair,claims,config,db,snapshot,code}=fixture(t);
  const {generation,codes}=await pair();
  const invitation=await reserveInvitation(db,config,claims,"/admin/login",start,generation);
  const session={sub:claims.sub,ownerGeneration:generation,invitation,iat:start/1000};
  assert.ok((await membership(db,config,session,start)).stepUp);
  await assert.rejects(membership(db,config,session,start+600000),{status:401});
  const other=await flow("wrong",start,{sub:"auth0|other"});
  await assert.rejects(other.begin(),{status:403});
  const lost=await flow("lost");await lost.begin();
  await lost.verify("recover",codes[0]);
  assert.equal(snapshot().generation,generation);
  await lost.cancel();
  const fresh=await flow("recover");await fresh.begin();
  await assert.rejects(fresh.verify("recover",codes[0]),{status:400});
  await fresh.verify("recover",codes[1]);
  const {otp}=await fresh.state();
  const updated=await fresh.verify("verify",otp.generate({timestamp:start}));
  assert.notEqual(updated.generation,generation);
  await assert.rejects(membership(db,config,session,start),{status:401});
  const next=await flow("another");await next.begin();
  await assert.rejects(next.verify("recover",codes[2]),{status:400});
  await assert.rejects(next.verify("setup",code),{status:400});
  db.sqlite.exec("UPDATE mp_beta_access SET revoked_at=1 WHERE id='owner'");
  assert.equal(snapshot(),undefined);
});
test("loss or replacement of the server binding cannot preserve an old staff session",async t=>{
  const {flow,pair,claims,config,db}=fixture(t);
  const {generation}=await pair();
  const invitation=await reserveInvitation(db,config,claims,"/admin/login",start,generation);
  const session={sub:claims.sub,ownerGeneration:generation,invitation,iat:start/1000};
  assert.equal((await membership(db,config,session,start)).stepUp,true);
  config.MARKETPLACE_OWNER_MFA=ownerMaterial(email,origin,start).binding;
  await assert.rejects(membership(db,config,session,start),{status:401});
  const rotated=await flow();
  await rotated.begin();
  assert.equal((await rotated.state()).stage,"setup");
  delete config.MARKETPLACE_OWNER_MFA;
  await assert.rejects(membership(db,config,session,start),{status:503});
  delete config.MARKETPLACE_STAFF_MFA;
  await assert.rejects(membership(db,config,session,start),{status:401});
});
test("forms enforce same origin, CSRF binding and size limits",async()=>{
  const submit=(body,source=origin)=>factorForm(new Request(origin,{method:"POST",headers:{
    origin:source,"content-type":"application/x-www-form-urlencoded"},body}),origin,"good");
  const form="action=verify&csrf=good&code=123456";
  await assert.rejects(submit(form,"https://another.example.test"),{status:403});
  await assert.rejects(submit(form+"&csrf=other"),{status:403});
  await assert.rejects(submit(form.replace("good","bad")),{status:403});
  await assert.rejects(submit(form+"x".repeat(512)),{status:413});
  assert.equal((await submit(form)).action,"verify");
});
