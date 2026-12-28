import test from "node:test";
import assert from "node:assert/strict";
import { stagingDemoRedirect } from "../lib/public-demo.mjs";

const origin = "https://staging.example.test";
const expectedDemo = "https://gauravkudeshia.github.io/human-connection/";

test("the staging home and old demo sign-in link send visitors to the public demo", () => {
  for (const path of ["/", "/signin-with-chatgpt?return_to=%2F"]) {
    for (const method of ["GET", "HEAD"]) {
      const response = stagingDemoRedirect(new Request(origin + path, { method }), "staging");
      assert.equal(response.status, 302);
      assert.equal(response.headers.get("Location"), expectedDemo);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
      assert.equal(response.body, null);
    }
  }
});

test("the demo redirect does not intercept managed sign-in, API calls, or account workspaces", () => {
  for (const path of ["/", "/signin-with-chatgpt"]) {
    for (const mode of [undefined, "production"])
      assert.equal(stagingDemoRedirect(new Request(origin + path), mode), undefined);
    assert.equal(stagingDemoRedirect(new Request(origin + path, { method: "POST" }), "staging"), undefined);
  }
  for (const path of [
    "/beta", "/login", "/host/login", "/admin/login", "/beta/guest", "/api/state",
    "/api/marketplace/auth/session", "/api/marketplace/auth/login", "/api/marketplace/auth/callback",
  ]) {
    assert.equal(stagingDemoRedirect(new Request(origin + path), "staging"), undefined);
  }
});
