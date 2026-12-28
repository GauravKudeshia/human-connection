import handler from "vinext/server/fetch-handler";
import { stagingDemoRedirect } from "../lib/public-demo.mjs";
import { runWithConnectorBinding } from "../lib/connector-context";
import type { ConnectorBinding } from "../lib/connector-contract.mjs";
import { runMarketplaceMaintenance } from "../lib/marketplace/maintenance.mjs";
import { protectWorkspace, signInFailurePage } from "../lib/marketplace/entry-response.mjs";
import { betaBoundary } from "../lib/marketplace/beta-access.mjs";
import { healthResponse } from "../lib/health.mjs";

const worker = {
  async scheduled(_event: ScheduledEvent, env: Cloudflare.Env) {
    await runMarketplaceMaintenance(env as unknown as Record<string, unknown>);
  },
  fetch(
    request: Request,
    env: Cloudflare.Env,
    ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>,
  ) {
    const config = env as unknown as Record<string, unknown>;
    const health = healthResponse(request, config);
    if (health) return health;
    const demoRedirect = stagingDemoRedirect(request, config.MARKETPLACE_MODE);
    if (demoRedirect) return demoRedirect;
    const denied = betaBoundary(request,config);
    if (denied) return protectWorkspace(signInFailurePage(request,denied.status) ?? denied);

    let binding = ctx.props?.CONNECTORS;
    // Local preview emulates the same request-scoped capability. This branch and
    // the auxiliary service binding are absent from production builds.
    if (import.meta.env.DEV && !binding && env.CONNECTORS) {
      const preview = env.CONNECTORS;
      const expiresAt = Date.now() + 60_000;
      binding = {
        async getContext() {
          if (Date.now() >= expiresAt)
            return { status: "request_context_expired" };
          return preview.getContext?.() ?? { status: "binding_unavailable" };
        },
        async invoke(connectorId, actionName, args) {
          if (Date.now() >= expiresAt) {
            return {
              status: "request_context_expired",
              message: "This request has expired. Please try again.",
            };
          }
          return preview.invoke(connectorId, actionName, args);
        },
      };
    }
    const result = runWithConnectorBinding(binding, () =>
      handler.fetch(request, env, ctx),
    );
    return config.MARKETPLACE_MODE === "staging"
      ? Promise.resolve(result).then(protectWorkspace)
      : result;
  },
};

export default worker;
