export const publicDemoUrl = "https://gauravkudeshia.github.io/human-connection/";

export function stagingDemoRedirect(request, mode) {
  if (mode !== "staging" || !["GET", "HEAD"].includes(request.method)) return;

  const path = new URL(request.url).pathname;
  if (path !== "/" && path !== "/signin-with-chatgpt") return;

  return new Response(null, {
    status: 302,
    headers: {
      Location: publicDemoUrl,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
