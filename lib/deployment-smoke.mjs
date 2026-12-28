import { publicDemoUrl } from "./public-demo.mjs";

export async function checkDeployment({ origin, release, authStart = false, fetcher = fetch }) {
  const url = new URL(origin);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw Error("Use an HTTPS application origin, or a local HTTP test origin, without credentials, a path or query.");
  if (!/^[a-f0-9]{7,40}$/.test(release || "")) throw Error("Provide the expected release fingerprint.");
  const checks = [];
  async function check(name, path, verify, method = "GET", headers = {}) {
    try {
      const response = await fetcher(new URL(path, url), { method, headers, redirect: "manual", signal: AbortSignal.timeout(10000), credentials: "omit", cache: "no-store" });
      checks.push({ name, passed: Boolean(await verify(response)), httpStatus: response.status });
    } catch {
      checks.push({ name, passed: false, httpStatus: null });
    }
  }
  await check("liveness and released artifact", "/healthz", async response => {
    if (response.status !== 200 || response.headers.get("cache-control") !== "no-store") return false;
    const body = await response.json();
    return body.status === "ok" && body.service === "stay-a-sec" && body.release === release;
  });
  for (const path of ["/", "/signin-with-chatgpt?return_to=https%3A%2F%2Fexample.invalid"])
    await check("public entry " + path.split("?")[0], path, response => response.status === 302 && response.headers.get("location") === publicDemoUrl && response.headers.get("cache-control") === "no-store");
  for (const path of ["/beta", "/host/login", "/admin/login"])
    await check("workspace " + path, path, response => response.status === 200 &&
      response.headers.get("content-type")?.includes("text/html") &&
      response.headers.get("content-security-policy")?.includes("frame-ancestors 'none'") &&
      response.headers.get("x-frame-options") === "DENY" &&
      response.headers.get("cache-control")?.includes("no-store") &&
      response.headers.get("referrer-policy") === "no-referrer");
  await check("canceled sign-in recovery", "/api/marketplace/auth/callback?error=access_denied", async response =>
    response.status === 401 && response.headers.get("content-type")?.includes("text/html") &&
    response.headers.get("referrer-policy") === "no-referrer" && (await response.text()).includes('href="/beta"'),
    "GET", { accept: "text/html" });
  await check("private media", "/api/marketplace/media?id=smoke-check", response =>
    response.status === 401 && response.headers.get("cache-control")?.includes("no-store"), "GET", { range: "bytes=0-1" });
  await check("anonymous session boundary", "/api/marketplace/auth/session", async response => {
    if (response.status !== 200 || !response.headers.get("cache-control")?.includes("no-store")) return false;
    const body = await response.json();
    return body.configured === true && body.authenticated === false && body.user === null &&
      body.publicConfig?.walletSimulation === true && body.publicConfig.inviteOnly === true &&
      body.publicConfig.guestInvitationsEnabled === false && body.publicConfig.betaPolicy === "private-us-adult-v1";
  });
  for (const resource of ["me", "release-readiness", "operations-summary", "analytics", "accounts", "applications", "privacy"])
    await check("unauthenticated denial " + resource, "/api/marketplace?resource=" + resource, response => response.status === 401 && response.headers.get("cache-control") === "no-store");
  if (authStart) for (const workspace of ["customer", "host", "staff"]) {
    await check(workspace + " sign-in start", "/api/marketplace/auth/login?workspace=" + workspace, response => {
      if (response.status !== 302) return false;
      const destination = new URL(response.headers.get("location"));
      if (workspace === "staff" && (destination.searchParams.get("max_age") !== "0" ||
          !(destination.searchParams.get("prompt") === "login" || destination.searchParams.has("acr_values")))) return false;
      const cookie = response.headers.get("set-cookie") || "";
      return destination.protocol === "https:" && destination.origin !== url.origin && destination.pathname.endsWith("/authorize") && destination.searchParams.get("response_type") === "code" && destination.searchParams.get("code_challenge_method") === "S256" && destination.searchParams.get("redirect_uri") === new URL("/api/marketplace/auth/callback", url).href && destination.searchParams.has("state") && destination.searchParams.has("nonce") && /HttpOnly/i.test(cookie) && /SameSite=Lax/i.test(cookie) && (url.protocol === "http:" || /Secure/i.test(cookie));
    });
  }
  return { passed: checks.every(check => check.passed), productionReady: false, checks };
}
