export const serverSecretNames = Object.freeze([
  "MARKETPLACE_OWNER_MFA",
  "MARKETPLACE_SESSION_SECRET", "MARKETPLACE_AUTH_CLIENT_SECRET", "DAILY_API_KEY", "DAILY_WEBHOOK_SECRET",
  "STRIPE_SANDBOX_SECRET_KEY", "STRIPE_SANDBOX_WEBHOOK_SECRET", "NOTIFICATION_DELIVERY_SECRET",
]);
const requiredWorkerRoutes = ["/", "/signin-with-chatgpt", "/healthz", "/api/*"];

export function validateStagingRelease(config, { secretNames = [] } = {}) {
  const failures = [];
  const need = (condition, code, message) => { if (!condition) failures.push({ code, message }); };
  const vars = config?.vars || {};
  if (vars.MARKETPLACE_STAFF_MFA !== undefined || secretNames.includes("MARKETPLACE_OWNER_MFA")) {
    need(vars.MARKETPLACE_STAFF_MFA==="totp" && secretNames.includes("MARKETPLACE_OWNER_MFA"),
      "OWNER_MFA","Declare totp and provision the dedicated encrypted owner MFA binding together.");
  }
  const flags = Array.isArray(config?.compatibility_flags) ? config.compatibility_flags : [];
  const redirectsSupported = flags.includes("fetch_redirect_error") ||
    (/^\d{4}-\d{2}-\d{2}$/.test(config?.compatibility_date || "") && config.compatibility_date >= "2026-12-22");
  need(redirectsSupported && !flags.includes("no_fetch_redirect_error"), "REDIRECT_MODE",
    "Enable fetch_redirect_error on Workers compatibility dates before 2026-12-22 so provider requests can safely reject redirects.");
  need(vars.DAILY_ALLOW_TEST_ROOMS === "false", "ROOMS", "Use only simulated rooms during the private beta.");
  need(vars.MARKETPLACE_BETA_ACCESS === "invite" && vars.MARKETPLACE_GUEST_INVITATIONS_ENABLED === "false",
    "INVITE_ONLY", "Require individual invitations and disable guest links.");
  for (const name of ["MARKETPLACE_BETA_OWNER_EMAIL","MARKETPLACE_SAFETY_EMAIL"])
    need(typeof vars[name] === "string" && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(vars[name]), name, "Set the authorized beta operator addresses.");
  need(typeof config?.name === "string" && config.name.endsWith("-staging"), "TARGET", "Choose the isolated staging Worker; live release is not implemented.");
  need(vars.MARKETPLACE_MODE === "staging" && vars.HC_MARKETPLACE_ENABLED === "true", "MODE", "Enable only the isolated staging profile.");
  need(vars.MARKETPLACE_WALLET_SIMULATION === "true", "WALLET", "This release candidate uses the simulated wallet; live funding is not implemented.");
  need(!["true", true].includes(vars.MARKETPLACE_ALLOW_TEST_TRANSFERS), "TRANSFERS", "Keep provider transfers disabled for this release candidate.");
  need(!serverSecretNames.some(name => Object.hasOwn(vars, name)), "PLAINTEXT_SECRET", "Server secrets must be stored as encrypted Worker secrets, not configuration vars.");
  const databases = config?.d1_databases || [];
  const database = databases.find(binding => binding.binding === "MARKETPLACE_DB");
  need(databases.length === 1 && database && typeof database.database_name === "string" && database.database_name.includes("staging") && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(database.database_id || "") && database.database_id !== "11111111-1111-4111-8111-111111111111", "DATABASE", "Use one explicit isolated staging marketplace database; do not deploy the generated demo DB binding.");
  const buckets = config?.r2_buckets || [];
  need(buckets.length === 1 && buckets[0].binding === "MARKETPLACE_MEDIA" && typeof buckets[0].bucket_name === "string" && buckets[0].bucket_name.includes("staging"), "MEDIA", "Use the explicit private staging media binding.");
  need(config?.keep_vars === true, "KEEP_VARS", "Preserve dashboard variables during this staged release; required profile values are still explicit here.");
  need(Array.isArray(config?.triggers?.crons) && config.triggers.crons.length === 1 && config.triggers.crons[0] === "* * * * *", "SCHEDULE", "Declare the minute maintenance schedule in the deployment configuration.");
  need(config?.observability?.enabled === true && config.observability.redact_query_string === true && config.observability.logs?.invocation_logs === false && typeof config.observability.head_sampling_rate === "number" && config.observability.head_sampling_rate > 0 && config.observability.head_sampling_rate <= 1, "LOGGING", "Enable sampled application logs with query redaction and automatic invocation logging disabled.");
  const routes = config?.assets?.run_worker_first;
  need(routes === true || (Array.isArray(routes) && requiredWorkerRoutes.every(path => routes.includes(path)) && !routes.some(path => path.startsWith("!"))), "ASSET_ROUTING", "Ensure the root, legacy sign-in, health and API routes reach the Worker.");
  need(typeof config?.main === "string" && /(?:^|\/)dist\/server\/index\.js$/.test(config.main), "SERVER_ARTIFACT", "Deploy the verified marketplace Worker build.");
  need(typeof config?.assets?.directory === "string" && /(?:^|\/)dist\/client\/?$/.test(config.assets.directory), "CLIENT_ARTIFACT", "Use the matching verified client build.");
  need(typeof vars.MARKETPLACE_RELEASE === "string" && /^[a-f0-9]{7,40}$/.test(vars.MARKETPLACE_RELEASE), "RELEASE", "Set a non-secret release fingerprint for post-deployment verification.");
  for (const name of ["MARKETPLACE_APP_ORIGIN", "MARKETPLACE_AUTH_ISSUER", "MARKETPLACE_AUTH_JWKS_URL"]) {
    let valid = false;
    try {
      const url = new URL(vars[name]);
      valid = url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash && !url.hostname.endsWith(".invalid");
      if (name === "MARKETPLACE_APP_ORIGIN") valid &&= url.pathname === "/";
    } catch { /* Report the field name, never its value. */ }
    need(valid, name, `Configure a valid HTTPS ${name}.`);
  }
  need(typeof vars.MARKETPLACE_AUTH_CLIENT_ID === "string" && vars.MARKETPLACE_AUTH_CLIENT_ID.trim().length > 0, "CLIENT_ID", "Configure the managed identity application client ID.");
  for (const name of ["MARKETPLACE_SESSION_SECRET", "MARKETPLACE_AUTH_CLIENT_SECRET"])
    need(secretNames.includes(name), "MISSING_SECRET", `Verify the encrypted ${name} exists in the target Worker.`);
  return { ok: failures.length === 0, target: "staging", productionReady: false, failures };
}
