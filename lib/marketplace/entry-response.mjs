// A browser navigating through OAuth should never be stranded on an API
// error. Do not reflect provider messages, codes, state or return URLs.
export function signInFailurePage(request, status, reason = "") {
  const path = new URL(request.url).pathname;
  if (request.method !== "GET" || !["/api/marketplace/auth/login", "/api/marketplace/auth/callback"].includes(path)
    || !request.headers.get("accept")?.includes("text/html") || status < 400) return;
  const temporary = status >= 500 || status === 429;
  let heading = status === 403 ? "Check your beta invitation" :
    temporary ? "Sign-in is temporarily unavailable" : "Sign-in didn’t finish";
  let help = status === 403
    ? "Use the verified email your host or organizer invited. Staff should use staff sign-in with their email and multi-factor verification. The private beta is available in the United States."
    : temporary
    ? "Wait a moment, then open your workspace to try again."
    : "If you just joined, check your inbox and verify your email. If you canceled or the link expired, start again from your workspace.";
  // Only use the server's classification after a signed callback. Never echo claims.
  if (path === "/api/marketplace/auth/callback" && status === 401 && reason === "EMAIL_UNVERIFIED") {
    heading = "Verify your email";
    help = "Open the verification email for the address you just used. Check spam if it’s missing. After you verify, return here and sign in again. Staff can set up Google Authenticator after this step.";
  } else if (path === "/api/marketplace/auth/callback" && status === 403 && reason === "OWNER_MFA_REQUIRED") {
    heading = "Use your staff account";
    help = "Choose Staff sign-in and type the email assigned to you and your password. Staff access requires a verified email and a fresh sign-in. Continue with Google opens a separate account.";
  }
  return new Response(`<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${heading} · Stay a Sec</title>
    <style>
      body{background:#fbf8f1;color:#283b30;font:1.1rem/1.6 system-ui;margin:0}
      main{max-width:32rem;margin:8vh auto;padding:1.5rem}
      h1{font:600 clamp(2rem,6vw,3rem)/1.12 Georgia,serif}
      a{display:block;padding:.8rem 1rem;color:#304c37;border:1px solid #637360;border-radius:.65rem;margin:.75rem 0;text-align:center}
      a:first-child{background:#364f39;color:white}a:focus-visible{outline:3px solid #8d452c;outline-offset:3px}
    </style></head><body><main><strong>stay a sec.</strong><h1>${heading}</h1><p>${help}</p>
    <nav aria-label="Workspaces"><a href="/beta">Return to Stay a Sec</a><a href="/host/login">Open host studio</a><a href="/admin/login">Staff sign-in</a></nav>
    </main></body></html>`, { status, headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff",
    } });
}

export function protectWorkspace(response) {
  if (!response.headers.get("content-type")?.toLowerCase().startsWith("text/html")) return response;
  const secured = new Response(response.body, response);
  const headers = secured.headers;
  headers.append("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  return secured;
}
