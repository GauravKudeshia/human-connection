import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { marketplaceFixture } from "../tests/marketplace-fixture.mjs";
import { createMarketplaceHttp } from "../lib/marketplace/http-router.mjs";
import { createExperienceService } from "../lib/marketplace/experience.mjs";
import { assertAccessibility } from "./browser-accessibility.mjs";

export async function verifyParticipants(browser, origin, css, bundle) {
  const f = await marketplaceFixture({hostCount:1,walletSimulation:true});
  const config = {MARKETPLACE_MODE:"staging", MARKETPLACE_WALLET_SIMULATION:"true"};
  const errors = [];
  const [available] = f.hosts;
  const applicant = await f.user("candidate");
  const shots = process.env.BROWSER_SCREENSHOTS;
  if (shots) await mkdir(shots,{recursive:true});
  async function visit(actor, test) {
    const context=await browser.newContext({viewport:{width:390,height:844}});
    try {
      const page=await context.newPage();
      page.setDefaultTimeout(6500);
      page.on("pageerror",err=>errors.push(err.message));
      const handle=createMarketplaceHttp({clock:f.clock,logger:()=>{},
        contextFor:async()=>({db:f.db,service:f.service,actor,clock:f.clock,config})});
      let failedOnce = false;
      await context.route("**/*",async route=>{
        const request=route.request();
        const url=new URL(request.url());
        if (url.origin!==origin) return route.abort();
        if (url.pathname==="/beta") return route.fulfill({contentType:"text/html",body:
          `<!doctype html><html lang="en"><meta charset="utf-8"><title>Stay a Sec test</title><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>`});
        if (url.pathname==="/app.js") return route.fulfill({contentType:"application/javascript",body:bundle});
        if (url.pathname==="/api/marketplace/auth/session")
          return route.fulfill({json:{configured:true,authenticated:true,publicConfig:{walletSimulation:true}}});
        if (url.pathname!=="/api/marketplace") return route.fulfill({status:404,body:""});
        if (actor===f.customer && !failedOnce && url.searchParams.get("resource")==="languages" && url.searchParams.has("experience")) {
          failedOnce=true;
          return route.fulfill({status:503,json:{error:{message:"Test language outage"}}});
        }
        const response=await handle(new Request(url,{method:request.method(),headers:request.headers(),
          body:request.postData()??undefined}));
        if (response.status>=400) errors.push([response.status,url.searchParams.get("resource")||request.postDataJSON().action]);
        return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
      });
      await page.clock.install();
      await page.goto(origin+"/beta");
      const button=name=>page.getByRole("button",{name,exact:true});
      const check=async label=>{
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),label);
        await assertAccessibility(page,label);
        if (shots) await page.screenshot({path:join(shots,label+".png"),fullPage:true});
      };
      await test(page,button,check);
      assert.deepEqual(errors,[]);
    } catch (e) {
      if (errors.length) console.error("Unexpected participant errors",errors);
      throw e;
    } finally {await context.close();}
  }
  try {
    await visit(applicant,async(page,button,check)=>{
      await button("Become a host").click();
      const next=()=>button("Continue").click();
      await page.getByLabel(/I meet the eligibility requirements in the draft Host/).check();
      await next();
      await page.getByLabel("Public display name").fill("Test applicant");
      await page.getByLabel("Biography").fill("I enjoy telling short stories.");
      await page.getByLabel(/Conversation topics/).fill("Books, Travel");
      await button("Save draft").click();
      await page.getByText("Application draft saved.",{exact:true}).waitFor();
      await check("application-390");
      await next();
      await page.getByLabel("Language code").fill("en");
      await button("Add or update language").click();
      await next();
      await page.getByRole("checkbox",{name:"Video"}).waitFor();
      await next();
      await next();
      await page.getByLabel(/I acknowledge the beta training/).check();
      await next();
      await button("Submit application").click();
      await page.getByText("Your host application is submitted.",{exact:true}).waitFor();
      assert.equal((await f.service.read(applicant,"application")).status,"SUBMITTED");
      const service=createExperienceService(f.db,{clock:f.clock,authorize:f.service.authorize,bucket:{put:async()=>{}}});
      await service.uploadPhoto(applicant,{consent:true,altText:"Test square",bytes:Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==","base64")},"test-photo");
      await page.clock.fastForward(9000);
      await button("Withdraw all photos").click();
      await check("media-consent-390");
      await button("Cancel").click();
      assert.equal((await service.photos(applicant))[0].status,"PENDING");
      await button("Withdraw all photos").click();
      await button("Confirm withdrawal").click();
      await page.getByText(/Latest photo · Withdrawn/i).waitFor();
      assert.equal((await service.photos(applicant))[0].status,"WITHDRAWN");
    });
    await visit(f.customer,async(page,button,check)=>{
      await page.getByRole("button",{name:/Hear Me Out/}).click();
      await button("Retry language check").click();
      await button("I’ll choose a host").click();
      const request=button("Request Fictional fixture 0");
      await request.waitFor();
      const open=button("View profile for Fictional fixture 0");
      for (const [width,height] of [[1440,900],[768,1024],[390,844],[320,700]]) {
        await page.setViewportSize({width,height});
        await check("discovery-"+width);
      }
      await open.focus();
      await open.press("Enter");
      await page.getByRole("dialog").waitFor();
      await check("host-dialog-320");
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({state:"hidden"});
      assert.ok(await open.evaluate(el=>el===document.activeElement));
      await page.clock.fastForward(31000);
      assert.equal(await request.isEnabled(),false);
      await button("Refresh availability").click();
      await page.getByText(/^Available at last check/).waitFor();
      assert.ok(await request.isEnabled());
      await request.click();
      await page.waitForURL(/booking=/);
      assert.equal((await f.service.read(f.customer,"bookings"))[0].status,"REQUESTED");
    });
    await f.act(available,"heartbeat",{available:false});
    await visit(f.other,async(page,button,check)=>{
      await page.getByRole("button",{name:/Hear Me Out/}).click();
      await button("Check future times").click();
      await page.getByText(/No scheduled times fit these choices/).waitFor();
      assert.equal(await button("Book for later").getAttribute("aria-pressed"),"true");
      await check("future-times-390");
    });
    console.log("Participant journeys passed with application, draft, withdrawal, language retry, keyboard dialog, stale results, booking and future times.");
  } finally { f.db.close(); }
}
