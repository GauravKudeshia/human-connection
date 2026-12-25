import { isolatedBeta } from "./beta-access.mjs";

const messages = new Map([
  ["CHECKING","The release check is running."],
  ["MISSING","Check the Daily key and webhook secret bindings."],
  ["DENIED","Daily denied access. Check the API key and the account’s webhook permissions."],
  ["UNAVAILABLE","The read-only request failed. Check provider availability."],
  ["BAD_REQUEST","Daily rejected the request. Verify the API key format and webhook access."],
  ["UNSUPPORTED","The listing endpoint was unavailable for this account. Check webhook support."],
  ["RATE_LIMITED","Daily limited the request. Wait for the next release before checking again."],
  ["PROVIDER_ERROR","Daily returned a server error. Check its service status."],
  ["TIMEOUT","The check timed out. Check provider connectivity."],
  ["NETWORK_ERROR","The request could not reach Daily. Check connectivity and credential format."],
  ["INVALID_RESPONSE","The webhook listing did not match the expected format."],
  ["REVIEW","Check the callback address and attendance event settings."],
  ["NO_WEBHOOK","Daily returned an empty webhook list. Register only the two attendance events on the staging callback."],
  ["OTHER_CALLBACK","No exact staging callback was found. Verify the Daily account and callback address before making changes."],
  ["DUPLICATE","More than one webhook uses the staging callback. Check for duplicate subscriptions."],
  ["EVENTS","Check the callback subscription. Both participant.joined and participant.left are required."],
  ["EXTRA_EVENTS","The callback receives more than the two attendance events. Review its scope."],
  ["INACTIVE","The matching webhook is inactive or has recent delivery failures. Review it in Daily."],
  ["KEY_MISMATCH","The signing configuration needs review before any room test."],
  ["SUBSCRIBED","The active callback subscribes to both attendance events. Signing material was unavailable for comparison."],
  ["MATCHED","The callback, attendance events and signing configuration match."],
]);

export function checkEnabled(config) {
  return config.MARKETPLACE_CHECK_DAILY === "true" && isolatedBeta(config)
    && /^[a-f0-9]{40}$/.test(config.MARKETPLACE_RELEASE || "");
}

async function inspectDaily(config, fetcher) {
  const { DAILY_API_KEY:key, DAILY_WEBHOOK_SECRET:secret } = config;
  if (!key || !secret) return "MISSING";
  const callback = new URL("/api/marketplace/daily-webhook",config.MARKETPLACE_APP_ORIGIN).href;
  const response = await fetcher("https://api.daily.co/v1/webhooks", {
    method:"GET", headers:{ Authorization:"Bearer " + key, Accept:"application/json" },
    redirect:"error", signal:AbortSignal.timeout(6000),
  });
  if (response.status === 401 || response.status === 403) return "DENIED";
  if (response.status === 400) {
    const body = await response.json().catch(()=>null);
    return body?.error === "authorization-header-error" ? "DENIED" : "BAD_REQUEST";
  }
  if (response.status === 404) return "UNSUPPORTED";
  if (response.status === 429) return "RATE_LIMITED";
  if (response.status >= 500) return "PROVIDER_ERROR";
  if (!response.ok) return "UNAVAILABLE";
  const data = await response.json().catch(()=>null);
  const hooks = Array.isArray(data) ? data : data?.data;
  if (!Array.isArray(hooks)) return "INVALID_RESPONSE";
  const matches = hooks.filter(hook=>hook?.url === callback);
  if (!hooks.length) return "NO_WEBHOOK";
  if (!matches.length) return "OTHER_CALLBACK";
  if (matches.length > 1) return "DUPLICATE";
  const [hook] = matches;
  if (hook.state !== "ACTIVE" || hook.failedCount > 0) return "INACTIVE";
  if (!Array.isArray(hook.eventTypes) || !["participant.joined","participant.left"].every(event=>hook.eventTypes.includes(event)))
    return "EVENTS";
  if (hook.eventTypes.length !== 2) return "EXTRA_EVENTS";
  if (!hook.hmac || typeof hook.hmac !== "string" || hook.hmac.includes("*")) return "SUBSCRIBED";
  try { return hook.hmac === secret && atob(secret).length >= 32 ? "MATCHED" : "KEY_MISMATCH"; }
  catch { return "KEY_MISMATCH"; }
}

async function checkAttempt(config, fetcher) {
  try { return await inspectDaily(config,fetcher); }
  catch (error) {
    if (["AbortError","TimeoutError"].includes(error?.name)) return "TIMEOUT";
    if (error instanceof TypeError) return "NETWORK_ERROR";
    return "UNAVAILABLE";
  }
}

// Only the scheduled Worker can claim this check. A page refresh never calls the provider.
export async function checkDailyRelease(config, clock=Date.now, fetcher=fetch) {
  if (!checkEnabled(config)) return;
  const db=config.MARKETPLACE_DB, release=config.MARKETPLACE_RELEASE, now=clock();
  const claim = await db.prepare(`INSERT INTO mp_beta_provider_check VALUES('daily',?,?,'CHECKING')
    ON CONFLICT(provider) DO UPDATE SET release=excluded.release,checked_at=excluded.checked_at,result='CHECKING'
    WHERE release<>excluded.release OR (result='CHECKING' AND checked_at<?)`).bind(release,now,now-300000).run();
  if (!claim.meta.changes) return;
  let status=await checkAttempt(config,fetcher);
  if (["TIMEOUT","NETWORK_ERROR","PROVIDER_ERROR"].includes(status))
    status=await checkAttempt(config,fetcher);
  await db.prepare(`UPDATE mp_beta_provider_check SET result=?
    WHERE provider='daily' AND release=? AND checked_at=?`).bind(status,release,now).run();
}

export async function dailyCheckSummary(db, config) {
  const row=await db.prepare("SELECT result,checked_at FROM mp_beta_provider_check WHERE release=? AND provider='daily'")
    .bind(config.MARKETPLACE_RELEASE).first();
  if (!row || !messages.has(row.result)) return {status:"PENDING",detail:"Awaiting this release’s scheduled check."};
  return {
    status:row.result,
    detail:messages.get(row.result)+" Checked "+new Date(row.checked_at).toISOString()+". A real signed delivery and a two-person test are still required.",
  };
}
