import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { marketplaceFixture } from "../tests/marketplace-fixture.mjs";
import { seedStaffQueueHistory } from "../tests/marketplace-queue-fixture.mjs";
import { createMarketplaceHttp } from "../lib/marketplace/http-router.mjs";
import { assertAccessibility } from "./browser-accessibility.mjs";

// Real components and HTTP handlers, with an explicit fictional identity and
// disposable SQLite database. This does not exercise hosted authentication.
const project = process.cwd();
const require = createRequire(join(project, "package.json"));
const { build } = require("esbuild");
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const { outputFiles: [bundle] } = await build({
  stdin: {
    contents: `import { createRoot } from "react-dom/client";
      import { OperationsWorkspace } from "./app/beta/beta-panels.jsx";
      import { createBetaApi } from "./app/beta/beta-api.mjs";
      const api = createBetaApi();
      const readOnly = () => { throw new Error("This fixture must not mutate records"); };
      createRoot(document.getElementById("root")).render(
        <main className="beta-shell"><OperationsWorkspace api={api} run={readOnly}
          busy={false} revision={0} roles={["admin"]} walletSimulation={false} /></main>);`,
    loader: "jsx",
    resolveDir: project,
  },
  plugins: [{
    name: "next-rendering-adapters",
    setup(build) {
      build.onResolve({ filter: /^next\/(image|link)$/ }, ({ path }) => ({ path, namespace: "adapter" }));
      build.onLoad({ filter: /.*/, namespace: "adapter" }, ({ path }) => ({
        contents: path === "next/link" ? "export default props => <a {...props} />;" : "export default ({unoptimized, ...props}) => <img {...props} />;",
        loader: "jsx", resolveDir: project,
      }));
    },
  }],
  bundle: true, write: false, platform: "browser", jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error",
});
const css = await readFile(join(project, "app/beta/beta.css"), "utf8");
const origin = "http://127.0.0.1:44719";
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome", chromiumSandbox: true, args: ["--disable-background-networking"] });
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 700 }]) {
    const f = await marketplaceFixture({ hostCount: 0 });
    seedStaffQueueHistory(f);
    const handle = createMarketplaceHttp({
      contextFor: async () => ({ db: f.db, service: f.service, actor: f.admin, config: {}, clock: f.clock }),
      logger: () => {}, clock: f.clock,
    });
    const context = await browser.newContext({ viewport });
    try {
      const page = await context.newPage();
      const errors = [];
      const requests = [];
      page.on("pageerror", error => errors.push(error.message));
      await context.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/staff") return route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stay a Sec staff fixture</title><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>` });
        if (url.pathname === "/app.js") return route.fulfill({ contentType: "application/javascript", body: bundle.text });
        if (url.pathname === "/api/marketplace") {
          assert.equal(route.request().method(), "GET");
          requests.push({ resource: url.searchParams.get("resource"), page: url.searchParams.get("page") });
          const response = await handle(new Request(url));
          return route.fulfill({ status: response.status, contentType: "application/json", body: await response.text() });
        }
        return route.fulfill({ status: 404, body: "Missing fixture route" });
      });
      await page.goto(origin + "/staff", { waitUntil: "load" });
      const cards = page.locator("article.beta-card");
      async function expectCards(count) {
        await page.waitForFunction(expected => document.querySelectorAll("article.beta-card").length === expected, count);
        assert.equal(await cards.count(), count);
      }
      for (const [tab, label, resource] of [
        ["Host reviews", "applications", "applications"],
        ["Privacy requests", "privacy requests", "privacy"],
        ["Account status", "accounts", "accounts"],
        ["Bookings", "bookings", "booking-oversight"],
        ["Host availability", "hosts", "availability"],
      ]) {
        await page.getByRole("group", { name: "Operations sections" }).getByRole("button", { name: tab, exact: true }).click();
        await expectCards(100);
        assert.deepEqual(requests.at(-1), { resource, page: "0" });
        if (resource === "applications") assert.equal(await cards.first().getByRole("heading", { level: 2 }).textContent(), "queue-101");
        if (resource === "privacy") {
          assert.match(await cards.first().textContent(), /Request reference queue-101/);
          assert.match(await cards.first().textContent(), /Active Safety hold · active-hold/);
        }
        await page.getByRole("button", { name: `Next ${label}`, exact: true }).click();
        const remaining = resource === "accounts" ? 8 : 4;
        await expectCards(remaining);
        assert.deepEqual(requests.at(-1), { resource, page: "1" });
        assert.equal(await page.getByRole("button", { name: `Next ${label}`, exact: true }).isDisabled(), true);
        assert.equal(await page.getByRole("button", { name: `Previous ${label}`, exact: true }).isEnabled(), true);
        if (resource === "applications") {
          assert.equal(await cards.first().getByRole("heading", { level: 2 }).textContent(), "queue-097");
          await page.getByRole("button", { name: "Previous applications", exact: true }).click();
          await expectCards(100);
          assert.equal(await cards.first().getByRole("heading", { level: 2 }).textContent(), "queue-101");
          await page.getByRole("button", { name: "Next applications", exact: true }).click();
          await expectCards(4);
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${tab} overflows at ${viewport.width}px`);
        if (viewport.width === 390) await assertAccessibility(page, `${tab} ${viewport.width}px`);
      }
      await page.getByRole("button", { name: "Service health", exact: true }).click();
      await page.getByRole("heading", { name: "Release and operations checks", exact: true }).waitFor();
      await page.getByText("Live launch is not enabled. Configured integrations still require hosted verification.", { exact: true }).waitFor();
      assert.equal(await page.getByText("No successful run recorded", { exact: false }).count(), 1);
      await assertAccessibility(page, `service health ${viewport.width}px`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
      if (process.env.BROWSER_SCREENSHOTS) {
        await mkdir(process.env.BROWSER_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: join(process.env.BROWSER_SCREENSHOTS, `staff-queues-${viewport.width}.png`) });
      }
      console.log(`Staff queue navigation passed at ${viewport.width}×${viewport.height}: five queues, both pages, priority, holds, tab reset, no overflow or page errors.`);
    } finally {
      await context.close();
      f.db.close();
    }
  }
} finally {
  await browser.close();
}
