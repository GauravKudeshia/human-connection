import { recoverUploads } from "./media-storage.mjs";
import { pruneTurns } from "./shared-turns.mjs";
import { checkDailyRelease, checkEnabled } from "./provider-check.mjs";
import { createSafetyEmail } from "./safety-email.mjs";
import { createMarketplace } from "./store.mjs";
import { createSessionService } from "./sessions.mjs";
import { createPaymentService } from "./finance.mjs";
import { createWallet } from "./wallet.mjs";
import { sweepGuestInvitations } from "./guest-invitations.mjs";
import { createPrivacy, privacyPolicyFromConfig } from "./privacy.mjs";
import { createStripeSandbox, createDailyTestProvider } from "./providers.mjs";
import { createOperations, createNotificationWebhook } from "./operations.mjs";
import { createMaintenanceState, maintenanceTaskNames } from "./maintenance-state.mjs";

function tasksFor(config, clock) {
  const db = config.MARKETPLACE_DB;
  const operations = createOperations(db, { clock });
  const policy = privacyPolicyFromConfig(config);
  const privacy = createPrivacy(db, { clock, bucket: config.MARKETPLACE_MEDIA, policy });
  return [
    { name: "alert_refresh", run: () => operations.refreshAlerts() },
    { name: "beta_daily_check", enabled: checkEnabled(config), run: () => checkDailyRelease(config,clock) },
    { name: "notification_delivery", enabled: ["sandbox","safety-email"].includes(config.NOTIFICATION_MODE), run: () => createOperations(db, {
      clock, notificationProvider: config.NOTIFICATION_MODE === "safety-email" ? createSafetyEmail(config)
        : createNotificationWebhook({ mode: "sandbox", url: config.NOTIFICATION_DELIVERY_URL, secret: config.NOTIFICATION_DELIVERY_SECRET }),
    }).dispatch({ limit: config.NOTIFICATION_MODE === "safety-email" ? 3 : 20 }) },
    { name: "session_expiry", run: async () => {
      const videoProvider = config.DAILY_ALLOW_TEST_ROOMS === "true" && typeof config.DAILY_API_KEY === "string"
        ? createDailyTestProvider({ apiKey: config.DAILY_API_KEY, allowTestRooms: true }) : undefined;
      if (config.MARKETPLACE_WALLET_SIMULATION === "true") await createWallet(db, { clock }).expire();
      await createSessionService(db, { clock, videoProvider }).expire();
      await createMarketplace(db, { clock }).expire();
    } },
    { name: "payment_reconciliation", enabled: typeof config.STRIPE_SANDBOX_SECRET_KEY === "string" && config.STRIPE_SANDBOX_SECRET_KEY.startsWith("sk_test_"),
      run: () => createPaymentService(db, { clock, provider: createStripeSandbox({ secretKey: config.STRIPE_SANDBOX_SECRET_KEY }) }).retryPending() },
    { name: "analytics_retention", run: () => operations.pruneAnalytics() },
    { name: "privacy_requests", run: () => privacy.run({ limit: 10 }) },
    { name: "privacy_retention", run: () => privacy.sweepExpired() },
    { name: "guest_retention", run: () => sweepGuestInvitations(db, { policy, clock }) },
    { name: "upload_recovery", run: () => recoverUploads(db, config.MARKETPLACE_MEDIA, clock()) },
    { name: "quota_pruning", run: () => {
      const cutoff = Math.floor(clock() / 60000) - 2;
      return db.batch([
        db.prepare("DELETE FROM mp_request_limits WHERE window<?").bind(cutoff),
        db.prepare("DELETE FROM mp_rate_limits WHERE window<?").bind(cutoff),
        ...(config.MARKETPLACE_WALLET_SIMULATION === "true" ? [pruneTurns(db,clock())] : []),
        ...(config.MARKETPLACE_BETA_ACCESS === "invite" ? [
          ...(config.MARKETPLACE_STAFF_MFA==="totp" ? [
            db.prepare("UPDATE mp_owner_mfa SET challenge_hash=NULL,challenge_until=NULL,pending_cipher=NULL WHERE challenge_until<=?").bind(clock())
          ]:[]),
          db.prepare(`UPDATE mp_beta_access SET revoked_at=?,email_hash=NULL,subject_hash=NULL
            WHERE id IN (SELECT id FROM mp_beta_access WHERE accepted_at IS NULL AND revoked_at IS NULL
              AND expires_at<=? AND id!='owner' ORDER BY expires_at LIMIT 100)`).bind(clock(),clock()),
        ] : []),
      ]);
    } },
  ];
}

// taskOverrides are dependency injection for local tests, never request input.
export async function runMarketplaceMaintenance(config, { clock = Date.now, logger = entry => console.info(JSON.stringify(entry)), taskOverrides } = {}) {
  if (config.HC_MARKETPLACE_ENABLED !== "true" || config.MARKETPLACE_MODE !== "staging" || !config.MARKETPLACE_DB)
    return { status: "DISABLED" };
  const runId = crypto.randomUUID();
  const startedAt = clock();
  const failures = [];
  const state = createMaintenanceState(config.MARKETPLACE_DB, { clock });
  try { await state.start(runId); } catch { failures.push("maintenance_recording"); }
  for (const task of tasksFor(config, clock)) {
    if (task.enabled === false) continue;
    try {
      const outcome = await (taskOverrides?.[task.name] || task.run)();
      // Dispatch records individual failures instead of throwing so retries
      // remain bounded. Surface those failures to the scheduler as well.
      if (task.name === "notification_delivery" && outcome?.failed > 0) failures.push(task.name);
    }
    catch { failures.push(task.name); }
  }
  try { await state.finish(runId, failures); }
  catch { if (!failures.includes("maintenance_recording")) failures.push("maintenance_recording"); }
  const result = { status: failures.length ? "FAILED" : "PASSED", failedTasks: failures, durationMs: Math.max(0, clock() - startedAt) };
  // Do not log provider exceptions, URLs, cookies, identifiers or configuration.
  logger({ event: "marketplace_maintenance", ...result });
  if (failures.length) throw new Error("Marketplace maintenance failed: " + failures.join(", "));
  return result;
}

export { maintenanceTaskNames };
