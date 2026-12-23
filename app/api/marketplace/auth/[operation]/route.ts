import {
  marketplaceConfig,
  marketplaceFailure,
} from "../../../../../lib/marketplace/http-context";
import {
  createBrowserAuth,
  browserAuthConfigured,
} from "../../../../../lib/marketplace/browser-auth.mjs";
import { signInFailurePage } from "../../../../../lib/marketplace/entry-response.mjs";
import { guestInvitationsEnabled } from "../../../../../lib/marketplace/guest-invitations.mjs";
import { walletSimulationEnabled } from "../../../../../lib/marketplace/pricing.mjs";

async function handle(request: Request) {
  const operation = new URL(request.url).pathname.split("/").at(-1);
  const config = marketplaceConfig(),
    db = config.MARKETPLACE_DB as D1Database | undefined;
  const configured = browserAuthConfigured(config);
  if (operation === "session" && request.method === "GET") {
    let user = null;
    if (configured && db) {
      try {
        user = await createBrowserAuth(db, config).identity(request);
      } catch (error) {
        if (
          !(
            error &&
            typeof error === "object" &&
            "status" in error &&
            error.status === 401
          )
        )
          return marketplaceFailure(error);
      }
    }
    return Response.json(
      {
        configured,
        authenticated: !!user,
        user,
        publicConfig: {
          walletSimulation: config.HC_MARKETPLACE_ENABLED === "true" && walletSimulationEnabled(config),
          guestInvitationsEnabled: guestInvitationsEnabled(config),
          stripePublishableKey:
            typeof config.STRIPE_SANDBOX_PUBLISHABLE_KEY === "string" &&
            config.STRIPE_SANDBOX_PUBLISHABLE_KEY.startsWith("pk_test_")
              ? config.STRIPE_SANDBOX_PUBLISHABLE_KEY
              : null,
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!configured || !db)
    return Response.json(
      {
        error: {
          code: "AUTH_NOT_CONFIGURED",
          message: "Staging sign-in is not configured.",
        },
      },
      { status: 503 },
    );
  const auth = createBrowserAuth(db, config);
  try {
    if (operation === "login" && request.method === "GET")
      return await auth.login(request);
    if (operation === "callback" && request.method === "GET")
      return await auth.callback(request);
    if (operation === "logout" && request.method === "POST")
      return await auth.logout(request);
    return Response.json(
      { error: { message: "Authentication operation not found." } },
      { status: 404 },
    );
  } catch (error) {
    return marketplaceFailure(error);
  }
}
async function secureHandle(request: Request) {
  const result = await handle(request).catch(marketplaceFailure);
  const response = signInFailurePage(request, result.status) ?? result;
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Content-Type-Options", "nosniff");
  return response;
}
export const GET = secureHandle;
export const POST = secureHandle;
