// Only synthetic material. Never write a screenshot, URI, code, cookie or seed to disk.
import assert from "node:assert/strict";
import { TOTP, Secret } from "otpauth";
import { launchBrowser } from "./browser-launch.mjs";
import { assertAccessibility } from "./browser-accessibility.mjs";
import { ownerMaterial } from "./owner-mfa-material.mjs";
import { staffSections } from "../app/beta/operations-model.mjs";

async function scan(context,locator,key) {
  if (!process.env.TEST_QR_DECODER) return;
  const {default:decode}=await import(process.env.TEST_QR_DECODER);
  const png=await locator.screenshot();
  const canvas=await context.newPage();
  const image=await canvas.evaluate(async encoded=>{
    const img=new Image();
    img.src="data:image/png;base64,"+encoded;
    await img.decode();
    const el=document.createElement("canvas");
    el.width=img.width;el.height=img.height;
    const ctx=el.getContext("2d");
    ctx.drawImage(img,0,0);
    return {w:img.width,h:img.height,data:[...ctx.getImageData(0,0,img.width,img.height).data]};
  },png.toString("base64"));
  await canvas.close();
  const qr=decode(new Uint8ClampedArray(image.data),image.w,image.h);
  assert.ok(qr,"expected scannable image");
  const url=new URL(qr.data);
  assert.ok(url.protocol==="otpauth:" && url.host==="totp" && url.searchParams.get("secret")===key &&
    url.searchParams.get("issuer")==="Stay a Sec" && url.searchParams.get("period")==="30");
  console.log("Independently decoded synthetic mobile QR matches the authenticator settings.");
}

export async function verifyOwnerMfa({makeWorker,migrate,origin,codes}) {
  const {code:setup,binding}=ownerMaterial("reviewer@example.test",origin);
  const mf=makeWorker({MARKETPLACE_STAFF_MFA:"totp",MARKETPLACE_OWNER_MFA:binding});
  let browser;
  const api=origin+"/api/marketplace",second=api+"/auth/second-factor";
  async function send(url,cookie="",init={}) {
    return mf.dispatchFetch(url,{redirect:"manual",cf:{country:"US"},...init,headers:{cookie,...init.headers}});
  }
  const lookup=(r,name)=>r.headers.getSetCookie().find(c=>c.startsWith(name+"="));
  const current=async cookie=>(await send(api+"/auth/session",cookie)).json();
  async function callback(sub,verified) {
    const login=await send(api+"/auth/login?workspace=staff");
    const params=new URL(login.headers.get("location")).searchParams;
    assert.equal(params.get("prompt"),"login");
    assert.equal(params.get("max_age"),"0");
    assert.equal(params.has("acr_values"),false);
    const code=crypto.randomUUID();
    codes.set(code,{sub,mfa:false,verified,nonce:params.get("nonce"),challenge:params.get("code_challenge")});
    return send(api+"/auth/callback?code="+code+"&state="+params.get("state"),lookup(login,"hc_beta_oauth").split(";")[0],{headers:{accept:"text/html"}});
  }
  async function signin() {
    const res=await callback("Reviewer",true);
    assert.equal(res.status,302);
    assert.equal(res.headers.get("location"),second);
    const header=lookup(res,"__Host-hc_owner_challenge");
    assert.ok(header && header.includes("HttpOnly") && header.includes("Secure") && header.includes("SameSite=Lax"));
    assert.ok(!lookup(res,"hc_beta_session") || lookup(res,"hc_beta_session").includes("Max-Age=0"));
    return header.split(";")[0];
  }
  try {
    const db=await migrate(mf);
    for (const [sub,verified,status,heading] of [
      ["Reviewer",false,401,"Verify your email"],
      ["SomeoneElse",false,401,"Verify your email"],
      ["SomeoneElse",true,403,"Use your staff account"],
    ]) {
      const denied=await callback(sub,verified);
      assert.equal(denied.status,status);
      const html=await denied.text();
      assert.ok(html.includes("<h1>"+heading+"</h1>"));
      assert.doesNotMatch(html,/@example\.test|otpauth:|<svg|SomeoneElse|Reviewer/i);
      assert.equal(denied.headers.has("set-cookie"),false);
      assert.match(denied.headers.get("cache-control"),/no-store/);
      for(const table of ["mp_owner_mfa","mp_beta_access","mp_auth_sessions"])
        assert.equal(await db.prepare("SELECT 1 FROM "+table).first(),null);
    }
    console.log("Unverified and mismatched staff accounts received private guidance without access.");
    const challenge=await signin();
    assert.equal((await current(challenge)).authenticated,false);
    assert.equal((await send(api+"?resource=beta-invites",challenge)).status,401);
    assert.equal((await send(second,challenge,{cf:{country:"CA"}})).status,403);
    assert.equal((await send(second,challenge,{method:"POST",headers:{origin:"https://other.example.test"}})).status,403);
    assert.equal(await db.prepare("SELECT 1 FROM mp_auth_sessions").first(),null);
    browser=await launchBrowser();
    const context=await browser.newContext({viewport:{width:320,height:750}});
    await context.addCookies([{url:origin,name:challenge.split("=")[0],value:challenge.split("=")[1],httpOnly:true,secure:true,sameSite:"Lax"}]);
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    let session;
    await page.route("**/*",async route=>{
      const req=route.request();
      if(req.url()!==second) return route.abort();
      const headers=await req.allHeaders();
      // WebKit omits cookies from intercepted request headers. Only forward
      // cookies the browser has actually accepted for the exact HTTPS URL.
      if (!headers.cookie) headers.cookie=(await context.cookies(req.url())).map(c=>c.name+"="+c.value).join("; ");
      let res=await send(second,headers.cookie,{method:req.method(),headers,body:req.postData()||undefined});
      if(req.method()==="POST" && req.postData()?.includes("action=setup")) {
        // WebKit's route.fulfill cannot emit 303. Assert it and follow the
        // same-origin GET against the compiled Worker inside this fixture.
        assert.equal(res.status,303);
        assert.equal(res.headers.get("location"),second);
        res=await send(second,headers.cookie);
        assert.equal(res.status,200);
      }
      if(lookup(res,"hc_beta_session")) session=lookup(res,"hc_beta_session").split(";")[0];
      const responseHeaders=Object.fromEntries(res.headers);
      delete responseHeaders["set-cookie"];
      delete responseHeaders["content-length"];
      await route.fulfill({status:res.status,headers:responseHeaders,body:await res.text()});
    });
    const go=async (name,value,label)=>{
      await page.getByLabel(name,{exact:true}).fill(value);
      await page.getByRole("button",{name:label,exact:true}).click();
    };
    const initial=await page.goto(second);
    assert.ok((await context.cookies()).some(c=>c.name==="__Host-hc_owner_challenge"));
    assert.equal(initial.status(),200);
    assert.ok(await page.getByRole("heading",{name:"Set up your authenticator"}).isVisible());
    const checkPage=async label=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await assertAccessibility(page,"staff "+label);
    };
    await checkPage("setup");
    await go("One-time setup code",setup,"Show my QR code");
    await page.locator("svg").waitFor();
    const secret=(await page.locator("details code").textContent()).trim();
    await scan(context,page.locator("svg"),secret);
    await checkPage("pairing");
    const otp=new TOTP({secret:Secret.fromBase32(secret)});
    const value=otp.generate();
    await go("Six-digit code",value,"Verify code");
    await page.getByText("Save your recovery codes",{exact:true}).waitFor();
    assert.equal(await page.locator("code").count(),6);
    await checkPage("recovery");
    assert.ok(session);
    const user=await current(session);
    assert.ok(user.authenticated && user.needsAcceptance && user.user.stepUp);
    const timeLeft = user.staffSession.expiresAt - user.staffSession.serverNow;
    assert.ok(timeLeft > 0 && timeLeft <= 600000);
    assert.equal((await send(second,challenge)).status,401);
    assert.equal((await send(api+"?resource=beta-invites",session)).status,403);
    const accept=await send(api+"/auth/accept",session,{method:"POST",headers:{origin,"content-type":"application/json"},
      body:JSON.stringify({adult:true,us:true,policyVersion:user.publicConfig.betaPolicy})});
    assert.equal(accept.status,200);
    assert.equal((await send(api+"?resource=beta-invites",session)).status,200);
    const overview=await (await send(api+"?resource=operations-summary",session)).json();
    assert.deepEqual(overview.data?.counts,{safety:0,urgent:0,applications:0,refunds:0,privacy:0});
    const report=await send(api+"?resource=analytics&from="+(Date.now()-86400000),session);
    assert.equal(report.status,200);
    assert.equal((await report.json()).data.wallet.calls,0);
    const sections = staffSections(["admin"],true);
    assert.equal(sections.length,22);
    for (const {key} of sections) {
      const url=api+"?resource="+encodeURIComponent(key);
      const result=await send(url,session);
      assert.equal(result.status,200,key+" should load for verified owner");
      assert.match(result.headers.get("cache-control"),/no-store/);
      const body=await result.json();
      assert.ok(body.data!=null && !body.error,key+" response data");
      assert.equal((await send(url)).status,401,key+" requires authentication");
    }
    console.log("All 22 operations resources load with staff MFA and refuse unsigned requests.");
    const health=await (await send(api+"?resource=release-readiness",session)).json();
    assert.ok(health.data?.checks?.some(c=>c.id==="owner_totp" && c.status==="PAIRED"));
    assert.ok(!JSON.stringify(health).includes(secret) && !JSON.stringify(health).includes(binding));
    const returning=await signin();
    const form=await (await send(second,returning)).text();
    assert.ok(!form.includes(secret) && !form.includes("<svg") && form.includes("Check your phone"));
    const csrf=form.match(/name="csrf" value="([^"]+)"/)[1];
    const submit=token=>send(second,returning,{method:"POST",headers:{origin,"content-type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({csrf,code:token,action:"verify"}).toString()});
    assert.equal((await submit(value)).status,400);
    const again=await submit(otp.generate({timestamp:Date.now()+30000}));
    assert.equal(again.status,303);
    assert.equal(again.headers.get("location"),origin+"/admin/login");
    assert.ok((await current(lookup(again,"hc_beta_session").split(";")[0])).user.stepUp);
    console.log("Compiled staff MFA, eligibility, replay checks and returning login passed in",browser.browserType().name());
  } finally {
    await browser?.close();
    await mf.dispose();
  }
}
