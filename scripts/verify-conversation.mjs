import assert from "node:assert/strict";
import { marketplaceFixture } from "../tests/marketplace-fixture.mjs";
import { createMarketplaceHttp } from "../lib/marketplace/http-router.mjs";
import { assertAccessibility } from "./browser-accessibility.mjs";

// Two independent contexts share one disposable marketplace, never the hosted service.
export async function verifyConversation(browser,origin,css,bundle) {
  for (const experience of ["laugh","hear"]) {
    const f=await marketplaceFixture({hostCount:1,walletSimulation:true});
    const [host]=f.hosts;
    const contexts=[], errors=[];
    const config={MARKETPLACE_MODE:"staging",MARKETPLACE_WALLET_SIMULATION:"true"};
    const handle=actor=>createMarketplaceHttp({
      clock:f.clock, logger:()=>{}, contextFor:async()=>({db:f.db,service:f.service,actor,config,clock:f.clock}),
    });
    async function post(actor,action,payload) {
      const response=await handle(actor)(new Request(origin+"/api/marketplace",{method:"POST",
        headers:{origin,"content-type":"application/json","idempotency-key":crypto.randomUUID()},
        body:JSON.stringify({action,payload})}));
      assert.equal(response.status,200);
      return (await response.json()).result;
    }
    try {
      const {booking}=await post(f.customer,"reserve",{...f.choice,experience,style:null,hostId:host.id});
      const bookingId=booking.id;
      await post(host,"accept",{bookingId});
      await post(f.customer,"wallet-fund",{cents:500});
      await post(f.customer,"wallet-start",{bookingId});
      for(const person of [host,f.customer])
        await post(person,"wallet-presence",{bookingId,connected:true});
      async function open(person,width) {
        const context=await browser.newContext({viewport:{width,height:844}});
        contexts.push(context);
        const page=await context.newPage();
        page.on("pageerror",err=>errors.push(err.message));
        const routeRequest=handle(person);
        await context.route("**/*",async route=>{
          const req=route.request(),url=new URL(req.url());
          if(url.origin!==origin) return route.abort();
          if(url.pathname==="/fixture") return route.fulfill({contentType:"text/html",body:
            '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Paired session</title><style>'+css+'</style><div id="root"></div><script src="/pair.js"></script></html>'});
          if(url.pathname==="/pair.js") return route.fulfill({contentType:"text/javascript",body:bundle});
          if(url.pathname!=="/api/marketplace") return route.abort();
          const result=await routeRequest(new Request(url,{method:req.method(),headers:{...req.headers(),origin},body:req.postData()||undefined}));
          if (!result.ok) errors.push("HTTP "+result.status);
          return route.fulfill({status:result.status,contentType:"application/json",body:await result.text()});
        });
        await page.goto(origin+"/fixture?id="+bookingId+"&experience="+experience+(person===host?"":"&guest=1"));
        return page;
      }
      const guestPage=await open(f.customer,320), hostPage=await open(host,390);
      const press=(page,name)=>page.getByRole("button",{name,exact:true}).click({timeout:10000});
      const visible=(page,pattern)=>page.getByText(pattern).first().waitFor({state:"visible",timeout:12000});
      if (experience==="laugh") {
        await press(hostPage,"Would you rather…");
        await visible(guestPage,/soundtrack for life/);
        await press(guestPage,"Entrance music");
        await visible(guestPage,/Waiting for the other/);
        assert.equal(await hostPage.getByText(/You chose|They chose/).count(),0);
        await press(hostPage,"A grocery store narrator");
        await visible(guestPage,/You chose Entrance music/);
        await visible(hostPage,/You chose A grocery store narrator/);
        await press(guestPage,"Next prompt");
        await visible(hostPage,/tiny café/);
        assert.equal(await hostPage.getByText(/You chose|They chose/).count(),0);
      } else {
        await press(guestPage,"Ask me more");
        await visible(hostPage,/Pick up on one detail/);
        assert.equal(await hostPage.getByRole("button",{name:"Clear cue"}).count(),0);
        await press(guestPage,"Clear cue");
        await visible(hostPage,/No cue yet/);
      }
      for(const page of [guestPage,hostPage]) {
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        await assertAccessibility(page,"paired "+experience+" "+page.viewportSize().width);
      }
      assert.deepEqual(errors,[]);
      console.log("Paired "+experience+" completed with two independent participants.");
    } finally {
      await Promise.all(contexts.map(context=>context.close()));
      f.db.close();
    }
  }
}
