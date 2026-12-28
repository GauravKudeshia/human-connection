import assert from "node:assert/strict";
import { createServer } from "node:http";
import {createRequire} from "node:module";
import {mkdir, readFile} from "node:fs/promises";
import {join} from "node:path";
import {marketplaceFixture} from "../tests/marketplace-fixture.mjs";
import {createVisitorHttp} from "../lib/marketplace/visitor-http.mjs";
import {assertAccessibility} from "./browser-accessibility.mjs";
import { verifyParticipants } from "./verify-participant-journeys.mjs";
import { verifyConversation } from "./verify-conversation.mjs";

const project = process.cwd();
const require = createRequire(join(project, "package.json"));
const {build} = require("esbuild");
import { launchBrowser, nextLinkKey } from "./browser-launch.mjs";
const {outputFiles: [bundle]} = await build({
  stdin: {
    contents: `import { createRoot } from "react-dom/client";
      import BetaApp from "./app/beta/beta-app.jsx";
      import { SharedActivity } from "./app/beta/beta-session.jsx";
      import { createBetaApi } from "./app/beta/beta-api.mjs";
      import { useState } from "react";
      const api=createBetaApi();
      const search=new URLSearchParams(location.search);
      function Pair() {
        const [revision, refresh] = useState(0);
        async function run(action,payload) {
          await api.act(action,payload);
          refresh(x=>x+1);
        }
        return <main className="beta-shell"><h1>Session</h1><h2>Activities</h2>
          <SharedActivity simulated customer={search.has("guest")} api={api} run={run}
            booking={{id:search.get("id"),experience:search.get("experience")}} revision={revision}/></main>
      }
      createRoot(document.getElementById("root")).render(search.has("id")?<Pair/>:<BetaApp workspace={search.has("staff")?"staff":"customer"} />);`,
    loader: "jsx",
    resolveDir: project,
  },
  plugins: [{
    name: "next-rendering-adapters",
    setup(build) {
      build.onResolve({filter: /^next\/(image|link)$/}, ({path}) => ({path, namespace: "adapter"}));
      build.onLoad({filter: /.*/, namespace: "adapter"}, ({path}) => ({
        contents: path === "next/link" ? "export default props => <a {...props} />;" : "export default ({unoptimized, ...props}) => <img {...props} />;",
        loader: "jsx",
        resolveDir: project,
      }));
    },
  }],
  bundle: true,
  write: false,
  platform: "browser",
  jsx: "automatic",
  define: {"process.env.NODE_ENV": '"production"'},
  logLevel: "error",
});
const css = await readFile(join(project, "app/beta/beta.css"), "utf8");
const portrait = await readFile(join(project, "public/moments/laugh.webp"));
// WebKit can omit HttpOnly cookie headers on intercepted requests. Use real
// loopback HTTP for consent and deletion, including Set-Cookie processing.
let visitHandler;
const server = createServer((req, res) => {
  if (!visitHandler || req.url !== "/api/marketplace/visitor" || req.method !== "POST") {
    res.writeHead(404).end();
    return;
  }
  visitHandler(req, res).catch(() => res.writeHead(500).end());
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;
const browser = await launchBrowser();
try {
  await verifyParticipants(browser,origin,css,bundle.text);
  await verifyConversation(browser,origin,css,bundle.text);
  for (const scenario of ["sample", "no-supply", "beta-invitations", "staff-expiry", "beta-acceptance", "session-503", "profile-503", "profile-401", "profile-malformed", "visit-forget-reload"]) {
    const context = await browser.newContext({viewport: {width: 390, height: 844}});
    const privacy = scenario === "visit-forget-reload" ? await marketplaceFixture({hostCount: 0}) : null;
    try {
      let sessionCalls = 0;
      let profileCalls = 0;
      let sampleRequests = 0;
      let pending = scenario === "beta-acceptance";
      const expiring = scenario === "staff-expiry";
      const admin = scenario === "beta-invitations" || expiring;
      const entry = {id:"b3f43e3d-97ab-45bc-bb0e-0db9019cf53d",expires_at:Date.now()+604800000};
      let allowed = false;
      const visitorActions = [];
      const visitor = privacy ? createVisitorHttp({storageFor: async () => ({db: privacy.db}), clock: privacy.clock}) : null;
      if (visitor) {
        visitHandler = async (req, res) => {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = Buffer.concat(chunks).toString();
          visitorActions.push(JSON.parse(body).action);
          const result = await visitor(new Request(origin + req.url, {
            method: req.method, headers: req.headers, body,
          }));
          res.writeHead(result.status, Object.fromEntries(result.headers));
          res.end(await result.text());
        };
        const consent = await context.request.post(origin + "/api/marketplace/visitor", {
          headers: { origin }, data: { action: "start", consent: true, consentVersion: "analytics-v1" },
        });
        assert.equal(consent.status(), 200);
        assert.equal((await context.cookies()).some(cookie => cookie.name === "hc_visit" && cookie.httpOnly), true);
        assert.deepEqual(visitorActions.splice(0), ["start"]);
      }
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await context.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/beta") return route.fulfill({contentType: "text/html", body: `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stay a Sec workspace fixture</title><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>`});
        if (url.pathname === "/app.js") return route.fulfill({contentType: "application/javascript", body: bundle.text});
        if (url.pathname === "/moments/laugh.webp") return route.fulfill({contentType: "image/webp", body: portrait});
        if (url.pathname === "/api/marketplace/visitor" && visitor) return route.continue();
        if (url.pathname === "/api/marketplace/auth/accept") {
          assert.deepEqual(route.request().postDataJSON(),{adult:true,us:true,policyVersion:"test-version"});
          pending=false;
          return route.fulfill({json:{accepted:true}});
        }
        if (url.pathname === "/api/marketplace/auth/session") {
          sessionCalls++;
          if (scenario === "sample") return route.fulfill({json:{configured:true,authenticated:false,
            publicConfig:{walletSimulation:true,inviteOnly:true}}});
          if (admin) return route.fulfill({json:{configured:true,authenticated:true,
            staffSession:{expiresAt:Date.now()+(expiring?3000:600000),serverNow:Date.now()},
            publicConfig:{walletSimulation:true,inviteOnly:true}}});
          if (pending) return route.fulfill({json:{configured:true,authenticated:true,needsAcceptance:true,
            publicConfig:{walletSimulation:true,inviteOnly:true,betaPolicy:"test-version"}}});
          if (scenario === "session-503" && sessionCalls === 1) return route.fulfill({status: 503, json: {error: {message: "Service unavailable"}}});
          return route.fulfill({json: {configured: true, authenticated: scenario !== "session-503", publicConfig: {walletSimulation: true}}});
        }
        if (url.pathname === "/api/marketplace") {
          sampleRequests++;
          const resource = url.searchParams.get("resource");
          if (admin) {
            if (resource === "me") return route.fulfill({json:{data:{id:"test-staff",roles:["customer","admin","safety"],staffStepUp:true,walletSimulation:true}}});
            if (resource === "operations-summary") return route.fulfill({json:{data:{counts:{safety:2,urgent:1,applications:0,privacy:1,refunds:0}}}});
            if (resource === "beta-invites") return route.fulfill({json:{data:{entries:allowed?[entry]:[],safetyContact:"owner@example.test"}}});
            if (route.request().method()==="POST") {
              const {action,payload}=route.request().postDataJSON();
              if (action==="beta-invite") {
                assert.equal(payload.email,"invitee@example.test");
                allowed=true;
                return route.fulfill({json:{result:entry}});
              }
              if (action==="beta-revoke") {
                assert.equal(payload.id,entry.id);
                allowed=false;
                return route.fulfill({json:{result:{revoked:true}}});
              }
            }
          }
          if (resource === "me") {
            profileCalls++;
            if (scenario === "profile-401") return route.fulfill({status: 401, body: "Session expired"});
            if (scenario === "profile-503" && profileCalls === 1) return route.fulfill({status: 503, json: {error: {message: "Service unavailable"}}});
            if (scenario === "profile-malformed" && profileCalls === 1) return route.fulfill({json: {data: null}});
            return route.fulfill({json: {data: {id: "test-profile", roles: ["customer"], eligible: false, walletSimulation:scenario === "no-supply"}}});
          }
          if (resource === "eligibility") return route.fulfill({json: {data: {eligible: false}}});
          return route.fulfill({json: {data: []}});
        }
        return route.fulfill({status: 404, body: "Missing fixture route"});
      });
      // Reload a settled workspace. The consent control renders before the two
      // initial reads finish, and a navigation can abort intercepted WebKit fetches.
      const settled = privacy ? ["eligibility", "languages"].map(resource =>
        page.waitForEvent("requestfinished", request =>
          new URL(request.url()).searchParams.get("resource") === resource)) : [];
      await page.goto(origin + (expiring?"/beta?staff":"/beta"), {waitUntil: "load"});
      for (const request of await Promise.all(settled)) {
        assert.equal((await request.response()).status(), 200);
      }
      if (scenario === "sample") {
        const sample=page.getByRole("region",{name:"Conversation sample"});
        await sample.waitFor({state:"visible"});
        const button=name=>sample.getByRole("button",{name,exact:true});
        for (const [width,height] of [[1440,900],[390,844],[320,700]]) {
          await page.setViewportSize({width,height});
          await button("Laugh").click();
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
          await assertAccessibility(page,"solo starter "+width);
          if (process.env.BROWSER_SCREENSHOTS)
            await page.screenshot({path:join(process.env.BROWSER_SCREENSHOTS,"starter-"+width+".png"),fullPage:true});
        }
        await button("Entrance music").click();
        await sample.getByText(/bought bananas/).waitFor();
        await button("Next card").click();
        await button("A talking toaster").click();
        await button("Talk").click();
        await button("Ask me more").click();
        await sample.getByText(/best part/).waitFor();
        await button("Play").click();
        await button("A library").click();
        await sample.getByText(/You got it/).waitFor();
        await button("A planetarium").click();
        await sample.getByText(/Our guess/).waitFor();
        await button("Laugh").click();
        // A background tween leaves light labels on the previous light surface.
        const unsafe = await sample.locator("button[aria-pressed]").evaluateAll(buttons =>
          buttons.filter(button => {
            const style = getComputedStyle(button);
            return style.transitionProperty.split(/,\s*/).some(name=>["all","color","background","background-color"].includes(name))
              && style.transitionDuration.split(/,\s*/).some(time=>parseFloat(time)>0);
          }).map(button=>button.textContent));
        assert.deepEqual(unsafe,[]);
        await assertAccessibility(page,"solo starter after rapid style changes");
        await page.reload({waitUntil:"load"});
        await button("Entrance music").waitFor();
        assert.equal(await button("Entrance music").getAttribute("aria-pressed"),"false");
        assert.equal(sampleRequests,0);
        assert.equal(profileCalls,0);
      } else if (scenario === "no-supply") {
        await page.getByRole("button",{name:/Hear Me Out/}).click();
        const sample=page.getByRole("region",{name:"Conversation sample"});
        await sample.getByRole("button",{name:"Just listen",exact:true}).click();
        await sample.getByText(/just listen for a bit/).waitFor();
        assert.equal(await page.getByRole("combobox",{name:"Conversation language"}).isEnabled(),false);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      } else if (expiring) {
        await page.getByText("1 urgent",{exact:true}).waitFor();
        await page.getByText(/Your staff session ended/).waitFor({timeout:7000});
        await page.getByRole("button",{name:"Staff sign-in"}).waitFor();
        assert.equal(await page.locator(".ops").count(),0);
      } else if (admin) {
        await page.getByRole("button",{name:"Operations",exact:true}).click();
        await page.getByText("1 urgent",{exact:true}).waitFor();
        for (const [width,height] of [[1440,940],[768,1024],[320,700],[390,844]]) {
          await page.setViewportSize({width,height});
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"Staff shell overflows at "+width);
          if (process.env.BROWSER_SCREENSHOTS) {
            await mkdir(process.env.BROWSER_SCREENSHOTS,{recursive:true});
            await page.screenshot({path:join(process.env.BROWSER_SCREENSHOTS,"staff-home-"+width+".png")});
          }
        }
        await page.getByText("Manage private beta invitations").click();
        const email=page.getByLabel("Tester email");
        await email.fill("invitee@example.test");
        await page.getByRole("button",{name:"Allow this email"}).click();
        const revoke=page.getByRole("button",{name:"Revoke b3f43e3d"});
        await revoke.waitFor({state:"visible"});
        assert.equal(await email.inputValue(),"");
        assert.equal(await page.getByRole("link",{name:"the host studio"}).getAttribute("href"),"/host/login");
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        await assertAccessibility(page,"manage-invitations");
        await revoke.click();
        await page.getByRole("button",{name:"Cancel",exact:true}).click();
        assert.ok(allowed);
        await revoke.click();
        await page.getByRole("button",{name:"Confirm revocation"}).click();
        await page.getByText("Access revoked.").waitFor({state:"visible"});
        assert.equal(allowed,false);
        await revoke.waitFor({state:"detached"});
      } else if (scenario === "beta-acceptance") {
        const enter=page.getByRole("button",{name:"Enter the private beta"});
        await enter.waitFor({state:"visible"});
        await assertAccessibility(page,scenario+"-pending");
        await page.locator("input[name=adult]").check();
        await enter.click();
        assert.ok(pending);
        assert.equal(profileCalls,0);
        await page.locator("input[name=us]").check();
        await enter.click();
        await page.getByRole("navigation",{name:"Your workspace"}).waitFor({state:"visible"});
        assert.equal(profileCalls,1);
        assert.equal(pending,false);
      } else if (scenario === "visit-forget-reload") {
        const checkbox = page.getByRole("checkbox", {name: "Allow optional measurement of this visit and experience selection"});
        await checkbox.waitFor({state: "visible"});
        await page.reload({waitUntil: "load"});
        await checkbox.waitFor({state: "visible"});
        assert.equal(await checkbox.isChecked(), false);
        assert.equal(privacy.db.sqlite.prepare("SELECT COUNT(*) n FROM mp_visit_sessions").get().n, 1);
        assert.deepEqual(visitorActions, []);
        await page.getByRole("button", {name: "Erase this visit", exact: true}).click();
        await page.getByRole("status").filter({hasText: "has been erased"}).waitFor({state: "visible"});
        assert.deepEqual(visitorActions, ["forget"]);
        assert.equal(privacy.db.sqlite.prepare("SELECT COUNT(*) n FROM mp_visit_sessions").get().n, 0);
        assert.equal((await context.cookies()).some(cookie => cookie.name === "hc_visit"), false);
        assert.equal(await checkbox.isChecked(), false);
      } else if (scenario === "profile-401") {
        await page.getByRole("button", {name: "Sign in or create an account"}).waitFor({state: "visible"});
        assert.equal(await page.getByRole("button", {name: "Try again"}).count(), 0);
        await page.keyboard.press(nextLinkKey(browser));
        assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), "Skip to content");
      } else {
        await page.getByRole("heading", {name: "We couldn’t open your workspace"}).waitFor({state: "visible"});
        assert.equal(await page.getByRole("button", {name: "Sign in or create an account"}).count(), 0);
        assert.equal(await page.getByRole("link", {name: "Try the interactive demo"}).getAttribute("href"), "https://gauravkudeshia.github.io/human-connection/");
        await page.getByRole("button", {name: "Try again"}).click();
        if (scenario === "session-503") {
          await page.getByRole("button", {name: "Sign in or create an account"}).waitFor({state: "visible"});
        } else {
          await page.getByRole("navigation", {name: "Your workspace"}).getByRole("button", {name: "Find a moment"}).waitFor({state: "visible"});
          assert.equal(profileCalls, 2);
        }
        assert.equal(sessionCalls, 2);
        assert.equal(await page.getByRole("button", {name: "Try again"}).count(), 0);
      }
      assert.deepEqual(errors, []);
      await assertAccessibility(page, scenario);
      console.log(`${scenario} passed (${sessionCalls} session requests, ${profileCalls} profile requests)`);
    } finally {
      await context.close();
      visitHandler = undefined;
      privacy?.db.close();
    }
  }
} finally {
  server.closeAllConnections();
  server.close();
  await browser.close();
}
