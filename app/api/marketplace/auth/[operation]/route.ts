import {
  marketplaceConfig,
  marketplaceFailure,
} from "../../../../../lib/marketplace/http-context";
import {
  createBrowserAuth,
  browserAuthConfigured,
} from "../../../../../lib/marketplace/browser-auth.mjs";
import { signInFailurePage } from "../../../../../lib/marketplace/entry-response.mjs";
import { localMfa } from "../../../../../lib/marketplace/owner-mfa.mjs";
import { factorFailure, factorPath } from "../../../../../lib/marketplace/mfa-page.mjs";
import { acceptBeta, inviteOnly, version } from "../../../../../lib/marketplace/beta-access.mjs";
import { createMarketplace } from "../../../../../lib/marketplace/store.mjs";
import { boundedJson } from "../../../../../lib/marketplace/http-handlers.mjs";
import { guestInvitationsEnabled } from "../../../../../lib/marketplace/guest-invitations.mjs";
import { walletSimulationEnabled } from "../../../../../lib/marketplace/pricing.mjs";
import { MarketplaceError } from "../../../../../lib/marketplace/errors.mjs";

async function handle(request: Request) {
  const operation = new URL(request.url).pathname.split("/").at(-1);
  const config = marketplaceConfig(),
    db = config.MARKETPLACE_DB as D1Database | undefined;
  const configured = browserAuthConfigured(config);
  if (operation === "session" && request.method === "GET") {
    let user = null;
    if (configured && db) {
      try {
        user = await createBrowserAuth(db, config).identity(request, true);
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
        ...(user && "staffExpiresAt" in user && typeof user.staffExpiresAt === "number"
          ? { staffSession: { expiresAt: user.staffExpiresAt, serverNow: Date.now() } } : {}),
        user: user ? { subject:user.subject, displayName:user.displayName, stepUp:user.stepUp } : null,
        needsAcceptance: !!(user && "needsAcceptance" in user && user.needsAcceptance),
        publicConfig: {
          inviteOnly: inviteOnly(config),
          staffAuthenticator: inviteOnly(config) && localMfa(config),
          betaPolicy: version,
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
    if (operation === "accept" && inviteOnly(config) && request.method === "POST") {
      if (request.headers.get("origin") !== new URL(request.url).origin ||
          request.headers.get("content-type")?.split(";")[0] !== "application/json")
        return Response.json({ error: { code:"ORIGIN_DENIED", message:"Use the beta enrollment page." } }, { status:403 });
      const principal = await auth.identity(request,true);
      const body = await boundedJson(request, 512);
      return Response.json(await acceptBeta(db,createMarketplace(db),principal,body));
    }
    if (operation === "second-factor") return await auth.secondFactor(request);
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
    if (operation === "callback" && error instanceof MarketplaceError) {
      const page = signInFailurePage(request, error.status, error.code);
      if (page) return page;
    }
    return marketplaceFailure(error);
  }
}
async function secureHandle(request: Request) {
  const result = await handle(request).catch(marketplaceFailure);
  const factor = new URL(request.url).pathname === factorPath;
  let response = result;
  if (result.status >= 400 && !result.headers.get("content-type")?.startsWith("text/html")) {
    response = factor ? factorFailure(result.status) : signInFailurePage(request, result.status) ?? result;
  }
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", factor ? "same-origin" : "no-referrer");
  response.headers.set("X-Content-Type-Options", "nosniff");
  return response;
}
export const GET = secureHandle;
export const POST = secureHandle;
