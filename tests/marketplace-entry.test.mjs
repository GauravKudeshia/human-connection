import test from "node:test";
import assert from "node:assert/strict";
import { signInFailurePage, protectWorkspace } from "../lib/marketplace/entry-response.mjs";

test("canceled and unavailable logins have safe workspace links without reflecting provider details", async () => {
  for (const endpoint of ["login", "callback"]) {
    const url = "https://example.test/api/marketplace/auth/" + endpoint + "?state=private-value&error_description=untrusted";
    const req = new Request(url, { headers: { Accept: "text/html,application/xhtml+xml" } });
    assert.equal(signInFailurePage(req, 302), undefined);
    assert.equal(signInFailurePage(new Request(url), 401), undefined);
    for (const status of [401, 429, 503]) {
      const response = protectWorkspace(signInFailurePage(req, status));
      assert.equal(response.status, status);
      const html = await response.text();
      assert.doesNotMatch(html, /private-value|untrusted/);
      assert.match(html, status === 401 ? /didn’t finish/ : /temporarily unavailable/);
      assert.deepEqual([...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]), ["/beta","/host/login","/admin/login"]);
      assert.equal(response.headers.get("referrer-policy"), "no-referrer");
      assert.equal(response.headers.get("x-frame-options"), "DENY");
      assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
      assert.match(response.headers.get("cache-control"), /no-store/);
    }
  }
  const stream = new Response("data", { headers: { "Content-Type": "audio/mp4" } });
  assert.equal(protectWorkspace(stream), stream);
})
