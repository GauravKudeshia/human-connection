import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {marketplaceFixture} from "../tests/marketplace-fixture.mjs";
import {createVisitorHttp} from "../lib/marketplace/visitor-http.mjs";
import {assertAccessibility} from "./browser-accessibility.mjs";

const project = process.cwd();
const require = createRequire(join(project, "package.json"));
const {build} = require("esbuild");
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const {outputFiles: [bundle]} = await build({
  stdin: {
    contents: `import { createRoot } from "react-dom/client";
      import BetaApp from "./app/beta/beta-app.jsx";
      createRoot(document.getElementById("root")).render(<BetaApp />);`,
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
const origin = "http://127.0.0.1:44718";
const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || "chrome", chromiumSandbox: true, args: ["--disable-background-networking"]});
try {
  for (const scenario of ["session-503", "profile-503", "profile-401", "profile-malformed", "visit-forget-reload"]) {
    const context = await browser.newContext({viewport: {width: 390, height: 844}});
    const privacy = scenario === "visit-forget-reload" ? await marketplaceFixture({hostCount: 0}) : null;
    try {
      let sessionCalls = 0;
      let profileCalls = 0;
      const visitorActions = [];
      const visitor = privacy ? createVisitorHttp({storageFor: async () => ({db: privacy.db}), clock: privacy.clock}) : null;
      if (visitor) {
        const consent = await visitor(new Request(origin + "/api/marketplace/visitor", {
          method: "POST", headers: {origin, "content-type": "application/json"},
          body: JSON.stringify({action: "start", consent: true, consentVersion: "analytics-v1"}),
        }));
        assert.equal(consent.status, 200);
        const token = consent.headers.get("set-cookie").split(";")[0].slice("hc_visit=".length);
        await context.addCookies([{name: "hc_visit", value: token, domain: "127.0.0.1", path: "/api/marketplace", httpOnly: true, sameSite: "Lax"}]);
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
        if (url.pathname === "/api/marketplace/visitor" && visitor) {
          visitorActions.push(route.request().postDataJSON().action);
          const response = await visitor(new Request(url, {method: route.request().method(), headers: await route.request().allHeaders(), body: route.request().postData()}));
          return route.fulfill({status: response.status, headers: Object.fromEntries(response.headers), body: await response.text()});
        }
        if (url.pathname === "/api/marketplace/auth/session") {
          sessionCalls++;
          if (scenario === "session-503" && sessionCalls === 1) return route.fulfill({status: 503, json: {error: {message: "Service unavailable"}}});
          return route.fulfill({json: {configured: true, authenticated: scenario !== "session-503", publicConfig: {walletSimulation: true}}});
        }
        if (url.pathname === "/api/marketplace") {
          const resource = url.searchParams.get("resource");
          if (resource === "me") {
            profileCalls++;
            if (scenario === "profile-401") return route.fulfill({status: 401, body: "Session expired"});
            if (scenario === "profile-503" && profileCalls === 1) return route.fulfill({status: 503, json: {error: {message: "Service unavailable"}}});
            if (scenario === "profile-malformed" && profileCalls === 1) return route.fulfill({json: {data: null}});
            return route.fulfill({json: {data: {id: "test-profile", roles: ["customer"], eligible: false}}});
          }
          if (resource === "eligibility") return route.fulfill({json: {data: {eligible: false}}});
          return route.fulfill({json: {data: []}});
        }
        return route.fulfill({status: 404, body: "Missing fixture route"});
      });
      await page.goto(origin + "/beta", {waitUntil: "load"});
      if (scenario === "visit-forget-reload") {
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
        await page.keyboard.press("Tab");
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
      privacy?.db.close();
    }
  }
} finally {
  await browser.close();
}
