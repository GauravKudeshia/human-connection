export function healthResponse(request, config = {}) {
  if (new URL(request.url).pathname !== "/healthz") return null;
  const headers = { "Cache-Control": "no-store", "Content-Type": "application/json", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
  if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  const release = typeof config.MARKETPLACE_RELEASE === "string" && /^[a-f0-9]{7,40}$/.test(config.MARKETPLACE_RELEASE) ? config.MARKETPLACE_RELEASE : "unversioned";
  return new Response(request.method === "HEAD" ? null : JSON.stringify({ status: "ok", service: "stay-a-sec", release }), { headers });
}
