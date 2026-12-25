import test from "node:test";
import assert from "node:assert/strict";
import { sqliteD1 } from "./marketplace-db.mjs";
import { checkDailyRelease, dailyCheckSummary } from "../lib/marketplace/provider-check.mjs";

const app="https://app.example.test";
const webhook = {url:app+"/api/marketplace/daily-webhook",state:"ACTIVE",failedCount:0,
  hmac:btoa("synthetic-test-only".repeat(2)),eventTypes:["participant.joined","participant.left"]};
function setup(t) {
  const db=sqliteD1();
  t.after(()=>db.close());
  return {MARKETPLACE_MODE:"staging",MARKETPLACE_BETA_ACCESS:"invite",MARKETPLACE_CHECK_DAILY:"true",
    MARKETPLACE_WALLET_SIMULATION:"true",DAILY_ALLOW_TEST_ROOMS:"false",MARKETPLACE_GUEST_INVITATIONS_ENABLED:"false",
    MARKETPLACE_RELEASE:"b".repeat(40),MARKETPLACE_APP_ORIGIN:app,MARKETPLACE_DB:db,DAILY_API_KEY:"fake-test-key",
    DAILY_WEBHOOK_SECRET:webhook.hmac};
}
test("one read-only Daily check per beta release, no provider response or key stored",async t=>{
  const config=setup(t);
  let calls=0;
  const run=()=>checkDailyRelease(config,()=>1800000000000,async(url,options)=>{
    calls++;
    assert.equal(url,"https://api.daily.co/v1/webhooks");
    assert.equal(options.method,"GET");
    assert.equal(options.redirect,"error");
    return Response.json([{...webhook,url:"https://another.example.test"},webhook]);
  });
  await Promise.all([run(),run(),run()]);
  assert.equal(calls,1);
  const data=await dailyCheckSummary(config.MARKETPLACE_DB,config);
  assert.equal(data.status,"MATCHED");
  const stored=await config.MARKETPLACE_DB.prepare("SELECT * FROM mp_beta_provider_check").first();
  for(const sensitive of [webhook.hmac,config.DAILY_API_KEY,app,"another.example.test"])
    assert.equal(JSON.stringify([data,stored]).includes(sensitive),false);
  config.MARKETPLACE_RELEASE="f".repeat(40);
  await run();
  assert.equal(calls,2);
  config.MARKETPLACE_MODE="production";
  config.MARKETPLACE_RELEASE="e".repeat(40);
  await run();
  assert.equal(calls,2);
});
test("failed delivery, absent signatures and under-scoped callbacks never certify a call",async t=>{
  let index=0;
  for(const [result,expected] of [
    [()=>Response.json([]),"NO_WEBHOOK"],
    [()=>Response.json([webhook,webhook]),"DUPLICATE"],
    [()=>Response.json([{...webhook,eventTypes:["participant.left"]}]),"EVENTS"],
    [()=>Response.json([{...webhook,eventTypes:[...webhook.eventTypes,"meeting.started"]}]),"EXTRA_EVENTS"],
    [()=>Response.json([{...webhook,url:app+"/other"}]),"OTHER_CALLBACK"],
    [()=>Response.json([{...webhook,state:"FAILED"}]),"INACTIVE"],
    [()=>Response.json([{...webhook,failedCount:2}]),"INACTIVE"],
    [()=>Response.json([{...webhook,hmac:"masked-value"}]),"KEY_MISMATCH"],
    [()=>Response.json([{...webhook,hmac:null}]),"SUBSCRIBED"],
    [()=>new Response("",{status:401}),"DENIED"],
    [()=>Response.json({error:"authorization-header-error",info:"private"},{status:400}),"DENIED"],
    [()=>new Response("private",{status:400}),"BAD_REQUEST"],
    [()=>new Response("private",{status:404}),"UNSUPPORTED"],
    [()=>new Response("private",{status:429}),"RATE_LIMITED"],
    [()=>new Response("private"),"INVALID_RESPONSE"],
    [()=>{throw new DOMException("private","TimeoutError");},"TIMEOUT"],
    [()=>{throw new TypeError("private");},"NETWORK_ERROR"],
    [()=>{throw Error("private");},"UNAVAILABLE"],
  ]) {
    const config=setup(t);
    await checkDailyRelease(config,()=>1800000000000+index++,result);
    const summary=await dailyCheckSummary(config.MARKETPLACE_DB,config);
    assert.equal(summary.status,expected);
    assert.equal(summary.detail.includes("private"),false);
  }
});
test("the release can recover once from a transient error, never retry a rejection",async t=>{
  for (const [responses,expected,calls] of [
    [[503,200],"MATCHED",2], [[502,503],"PROVIDER_ERROR",2],
    [[429],"RATE_LIMITED",1], [[403],"DENIED",1], [[400],"BAD_REQUEST",1],
  ]) {
    const config=setup(t);
    let attempts=0;
    const get=()=>Response.json([webhook],{status:responses[attempts++]});
    await checkDailyRelease(config,Date.now,get);
    await checkDailyRelease(config,Date.now,get);
    assert.equal(attempts,calls);
    assert.equal((await dailyCheckSummary(config.MARKETPLACE_DB,config)).status,expected);
  }
});
