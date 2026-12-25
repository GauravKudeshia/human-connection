import { browserAuthConfigured } from "./browser-auth.mjs";
import { ownerPaired } from "./owner-mfa.mjs";
import { checkEnabled, dailyCheckSummary } from "./provider-check.mjs";
import { safetyEmailConfigured } from "./safety-email.mjs";
import { privacyPolicyFromConfig } from "./privacy.mjs";
import { createMaintenanceState } from "./maintenance-state.mjs";

function httpsEndpoint(value) {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password && !url.hash && !url.hostname.endsWith(".invalid"); }
  catch { return false; }
}
const present = value => typeof value === "string" && value.trim().length > 0;

export async function readOperationalReadiness({ db, config, service, actor, clock = Date.now }) {
  await service.authorize(actor, ["admin"], true);
  const checks = [];
  const add = (id, label, status, detail) => checks.push({ id, label, status, detail });
  add("runtime", "Release environment", config.MARKETPLACE_MODE === "staging" ? "STAGING" : "DISABLED",
    "This implementation supports isolated staging. Live payment and payout activation is not implemented.");
  add("authentication", "Managed sign-in", browserAuthConfigured({ ...config, MARKETPLACE_DB: db }) && present(config.MARKETPLACE_AUTH_CLIENT_SECRET) && httpsEndpoint(config.MARKETPLACE_AUTH_ISSUER) && httpsEndpoint(config.MARKETPLACE_AUTH_JWKS_URL) ? "CONFIGURED" : "MISSING",
    "Configuration alone does not verify sign-up, recovery, independent accounts or staff MFA.");
  if (config.MARKETPLACE_STAFF_MFA==="totp") {
    add("owner_totp","Staff Google Authenticator",await ownerPaired(db,config) ? "PAIRED" : "PENDING",
      "A fresh verification is required for owner access. Keep recovery codes separate from the phone.");
  }
  add("private_media", "Private host media", ["get", "put", "delete"].every(method => typeof config.MARKETPLACE_MEDIA?.[method] === "function") ? "CONFIGURED" : "MISSING",
    "Host uploads require the private media binding and a hosted access/moderation rehearsal.");
  add("calls", "Daily call integration", config.DAILY_ALLOW_TEST_ROOMS === "true" && present(config.DAILY_API_KEY) && present(config.DAILY_WEBHOOK_SECRET) ? "CONFIGURED" : "DISABLED",
    "Real two-person calls, signed attendance and reconnect behavior require a hosted test. Wallet calls remain simulated.");
  if (checkEnabled(config)) {
    const summary = await dailyCheckSummary(db,config);
    add("daily_webhook","Daily attendance setup",summary.status,summary.detail);
  }
  add("payments", "Live payments and host payouts", "NOT_IMPLEMENTED",
    "Requires an approved provider and funds flow, a live adapter, payout implementation and end-to-end reconciliation. Sandbox configuration cannot satisfy this check.");
  if (config.NOTIFICATION_MODE === "safety-email")
    add("notifications", "Safety email only", safetyEmailConfigured(config) ? "CONFIGURED" : "MISSING",
      "Verify delivery in the safety inbox and rehearse staff response. Other notifications remain in the workspace.");
  else
    add("notifications", "External operational notifications", config.NOTIFICATION_MODE === "sandbox" && httpsEndpoint(config.NOTIFICATION_DELIVERY_URL) && present(config.NOTIFICATION_DELIVERY_SECRET) ? "CONFIGURED" : "MISSING",
      "An authorized sandbox destination and a recorded delivery receipt are required. In-app alerts do not prove that an operator received them.");
  add("retention", "Reviewed data-retention configuration", privacyPolicyFromConfig(config) ? "CONFIGURED" : "MISSING",
    "All retention durations and the reviewed version must be explicit. Provider-side erasure remains a separate operation.");
  let maintenance;
  try {
    maintenance = await createMaintenanceState(db, { clock }).read();
    const status = maintenance.status === "FAILED" ? "FAILED" : maintenance.stale ? "STALE" : maintenance.status === "RUNNING" ? "RUNNING" : "CURRENT";
    add("maintenance", "Background maintenance", status,
      status === "CURRENT" ? "A successful run was recorded within five minutes." : "Verify the deployed schedule, latest task outcome and operational ownership.");
  } catch {
    maintenance = { status: "UNAVAILABLE", lastSuccessAt: null, failedTasks: [], stale: true };
    add("maintenance", "Background maintenance", "UNAVAILABLE", "Could not read maintenance evidence. Verify database availability and the maintenance migration.");
  }
  add("acceptance", "Hosted and operating acceptance", "UNVERIFIED",
    "Provider transactions/calls, recovery, physical devices, accessibility and named host/safety/finance coverage require recorded acceptance evidence.");
  return { checkedAt: clock(), productionReady: false, checks, maintenance };
}
