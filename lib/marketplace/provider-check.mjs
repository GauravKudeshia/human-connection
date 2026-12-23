import { isolatedBeta } from "./beta-access.mjs";

const messages = new Map([
  ["CHECKING","The release check is running."],
  ["MISSING","Check the Daily key and webhook secret bindings."],
  ["DENIED","Daily denied access. Check the API key and the account’s webhook permissions."],
  ["UNAVAILABLE","The read-only request failed. Check provider availability."],
  ["REVIEW","Check the exact callback address, number of matching webhooks and event settings."],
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
  if (!response.ok) return "UNAVAILABLE";
  const data = await response.json();
  const hooks = Array.isArray(data) ? data : data?.data;
  if (!Array.isArray(hooks)) return "REVIEW";
  const matches = hooks.filter(hook=>hook?.url === callback);
  if (matches.length !== 1) return "REVIEW";
  const [hook] = matches;
  if (hook.state !== "ACTIVE" || hook.failedCount > 0) return "INACTIVE";
  if (!Array.isArray(hook.eventTypes) || !["participant.joined","participant.left"].every(event=>hook.eventTypes.includes(event)))
    return "REVIEW";
  if (!hook.hmac || typeof hook.hmac !== "string" || hook.hmac.includes("*")) return "SUBSCRIBED";
  return hook.hmac === secret && atob(secret).length >= 32 ? "MATCHED" : "KEY_MISMATCH";
}

// Only the scheduled Worker can claim this check. A page refresh never calls the provider.
export async function checkDailyRelease(config, clock=Date.now, fetcher=fetch) {
  if (!checkEnabled(config)) return;
  const db=config.MARKETPLACE_DB, release=config.MARKETPLACE_RELEASE, now=clock();
  const claim = await db.prepare(`INSERT INTO mp_beta_provider_check VALUES('daily',?,?,'CHECKING')
    ON CONFLICT(provider) DO UPDATE SET release=excluded.release,checked_at=excluded.checked_at,result='CHECKING'
    WHERE release<>excluded.release OR (result='CHECKING' AND checked_at<?)`).bind(release,now,now-300000).run();
  if (!claim.meta.changes) return;
  let status;
  try { status=await inspectDaily(config,fetcher); }
  catch { status="UNAVAILABLE"; }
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
