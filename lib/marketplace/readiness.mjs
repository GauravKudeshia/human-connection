import { browserAuthConfigured } from "./browser-auth.mjs";
import { ownerPaired } from "./owner-mfa.mjs";
import { checkEnabled, dailyCheckSummary } from "./provider-check.mjs";
import { safetyEmailConfigured } from "./safety-email.mjs";
import { privacyPolicyFromConfig } from "./privacy.mjs";
import { createMaintenanceState } from "./maintenance-state.mjs";
import { supplyFor } from "./supply.mjs";

function httpsEndpoint(value) {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password && !url.hash && !url.hostname.endsWith(".invalid"); }
  catch { return false; }
}
const present = value => typeof value === "string" && value.trim().length > 0;

// Report unresolved safety notifications independently of cron success. A
// terminal failure otherwise disappears from dispatch after the retry limit.
export async function safetyDeliveryCheck(db, clock = Date.now) {
  const counts = await db.prepare(`SELECT COUNT(*) total,
      sum(CASE WHEN n.status='DELIVERED' THEN 1 ELSE 0 END) accepted,
      sum(CASE WHEN n.status<>'DELIVERED' AND n.attempts>=5 THEN 1 ELSE 0 END) exhausted,
      sum(CASE WHEN n.status='FAILED' THEN 1 ELSE 0 END) failed,
      min(CASE WHEN n.status IS NULL OR n.status<>'DELIVERED' THEN a.created_at END) oldest
    FROM mp_operator_alerts a LEFT JOIN mp_beta_access b
      ON b.id='owner' AND b.revoked_at IS NULL AND b.accepted_at IS NOT NULL
    LEFT JOIN mp_notifications n ON n.id='alert:'||a.id||':'||b.user_id
    WHERE a.kind IN ('urgent_case_backlog','guest_safety_follow_up') AND a.resolved_at IS NULL`).first();
  if (!counts.total) return ["IDLE", "No open safety alerts. Inbox delivery still needs an independent test."];
  const waiting = counts.total - Number(counts.accepted);
  if (!waiting) return ["ACCEPTED", "The service accepted all current safety notifications. Check for a human response."];
  const age = Math.max(0, Math.floor((clock() - counts.oldest) / 60000));
  const status = counts.exhausted ? "FAILED" : counts.failed ? "RETRYING" : age >= 5 ? "OVERDUE" : "PENDING";
  return [status, `${waiting} awaiting delivery. Oldest alert opened ${age} min ago. ${Number(counts.exhausted)} out of retries. Review safety cases and guest reports directly.`];
}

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
  if (service.privateBeta) {
    const { supplyJoins, approvedSupply } = supplyFor(true);
    const { total } = await db.prepare(`SELECT count(DISTINCT h.user_id) AS total
      ${supplyJoins} WHERE ${approvedSupply} AND c.expires_at>?`).bind(clock()).first();
    add("beta_hosts", "Hosts eligible for the private beta", total ? "REVIEWED" : "NO_HOSTS",
      total ? `${total} with a current review and certification. Guests also need a compatible language, format and time.`
        : "No host has a current review and certification. Invite a tester, review their application and certify an experience before matching.");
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
  if (config.NOTIFICATION_MODE === "safety-email" || config.MARKETPLACE_BETA_ACCESS === "invite") {
    try {
      const [status, detail] = await safetyDeliveryCheck(db, clock);
      add("safety_delivery", "Safety alert delivery", status, detail);
    } catch {
      add("safety_delivery", "Safety alert delivery", "UNAVAILABLE", "Check open safety cases and guest reports directly.");
    }
  }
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
