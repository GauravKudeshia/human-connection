import { requireCondition as need, queueOffset } from "./errors.mjs";
import { identityFromClaims } from "./auth.mjs";
import { localMfa, activeFactor } from "./owner-mfa.mjs";

export const version = "private-us-adult-v1";
const week = 7 * 86400000;
const digest = async (kind, value) => Buffer.from(await crypto.subtle.digest("SHA-256",
  new TextEncoder().encode("stay-a-sec:beta:" + kind + ":" + value))).toString("base64url");
const address = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const valid = value => value.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(value);
const ownerAddress = config => address(config.MARKETPLACE_BETA_OWNER_EMAIL);
export const inviteOnly = config => config.MARKETPLACE_BETA_ACCESS === "invite";
export function isolatedBeta(config) {
  return inviteOnly(config) && config.MARKETPLACE_MODE === "staging" &&
    config.MARKETPLACE_WALLET_SIMULATION === "true" && config.DAILY_ALLOW_TEST_ROOMS === "false" &&
    config.MARKETPLACE_GUEST_INVITATIONS_ENABLED === "false" &&
    !["true",true].includes(config.MARKETPLACE_ALLOW_TEST_TRANSFERS);
}
const denied = "Sign in with the verified email on your invitation.";
const expired = "Your beta access has changed. Sign in again.";

// Only Cloudflare's trusted request metadata can establish location. Never accept a browser header.
export function betaBoundary(request, config) {
  if (config.MARKETPLACE_MODE !== "staging") return;
  let path = new URL(request.url).pathname;
  try { path = decodeURIComponent(path).replaceAll("\\","/").replace(/\/{2,}/g,"/"); }
  catch { return new Response(null,{status:400}); }
  if (!/^\/api\/marketplace(?:\/|$)/i.test(path)) return;
  if (["/api/marketplace/daily-webhook", "/api/marketplace/stripe-webhook",
    "/api/marketplace/privacy-receipt", "/api/marketplace/auth/logout"].includes(path)) return;
  function fail(code, message, status) {
    return Response.json({ error: { code, message } }, { status, headers: {
      "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff",
    } });
  }
  if (!isolatedBeta(config) || !valid(ownerAddress(config)))
    return fail("BETA_CONFIGURATION", "Beta access is temporarily unavailable.", 503);
  if (path.startsWith("/api/marketplace/demo-guest")) return fail("FORBIDDEN", "This beta requires an invitation.",403);
  // Allow public entry and sign-out globally. Enforce location for enrollment, callback and all private use.
  if (path === "/api/marketplace/auth/login" || (path === "/api/marketplace/auth/session" &&
      !request.headers.get("cookie")?.includes("hc_beta_session=") && !request.headers.has("authorization"))) return;
  if (request.cf?.country !== "US") return fail("US_ONLY", "The private beta is available in the United States only.", 403);
}

export async function reserveInvitation(db, config, claims, workspace, now, generation = undefined) {
  const email = address(claims.email);
  need(claims.email_verified === true && valid(email), "INVITATION_REQUIRED", denied, 403);
  const owner = email === ownerAddress(config);
  const hash = await digest("address", email);
  const subject = await digest("subject", claims.sub);
  if (owner) {
    // Never promote a social login, caller-provided address or an unverified identity.
    need(workspace === "/admin/login" && claims.sub.startsWith("auth0|") &&
      (localMfa(config) ? await activeFactor(db,config,subject,generation) : identityFromClaims(claims, now).stepUp), "OWNER_MFA_REQUIRED",
      "Use staff sign-in with the verified email and multi-factor authentication.", 403);
    await db.prepare("INSERT OR IGNORE INTO mp_beta_access(id,email_hash,created_at) VALUES('owner',?,?)").bind(hash,now).run();
  }
  const row = await db.prepare(`UPDATE OR IGNORE mp_beta_access SET subject_hash=?
    WHERE email_hash=? AND revoked_at IS NULL AND (subject_hash IS NULL OR subject_hash=?)
    AND (id='owner')=? AND (id='owner' OR accepted_at IS NOT NULL OR expires_at>?)
    RETURNING id`).bind(subject,hash,subject,owner?1:0,now).first();
  need(row, "INVITATION_REQUIRED", denied, 403);
  return row.id;
}

export async function membership(db, config, payload, now) {
  need(typeof payload.invitation === "string", "UNAUTHENTICATED", expired, 401);
  const hash = await digest("subject",payload.sub);
  const row = await db.prepare(`SELECT b.id,b.policy_version,b.user_id,b.email_hash,u.status
    FROM mp_beta_access b LEFT JOIN mp_users u ON u.id=b.user_id
    WHERE b.id=? AND b.subject_hash=? AND b.revoked_at IS NULL
    AND (b.id='owner' OR b.accepted_at IS NOT NULL OR b.expires_at>?)`).bind(payload.invitation,hash,now).first();
  need(row && (!row.user_id || row.status === "ACTIVE"),"UNAUTHENTICATED",expired,401);
  if (row.id === "owner") need(row.email_hash === await digest("address",ownerAddress(config)),
    "UNAUTHENTICATED",expired,401);
  if (row.id==="owner" && (localMfa(config) || payload.ownerGeneration)) {
    need(localMfa(config),"UNAUTHENTICATED",expired,401);
    need(await activeFactor(db,config,hash,payload.ownerGeneration) &&
      Number.isSafeInteger(payload.iat) && payload.iat*1000>now-600000,"UNAUTHENTICATED",expired,401);
    return { inviteId:row.id, needsAcceptance:row.policy_version!==version, stepUp:true };
  }
  return { inviteId: row.id, needsAcceptance: row.policy_version !== version };
}

export async function acceptBeta(db, service, identity, body, now = Date.now()) {
  need(body?.adult === true && body.us === true && body.policyVersion === version,
    "ELIGIBILITY_REQUIRED","Confirm both participation requirements to continue.",400);
  const owner = identity.inviteId === "owner";
  need(!owner || identity.stepUp, "STEP_UP_REQUIRED","Return to staff sign-in to verify your identity.",403);
  const actor = await service.provisionIdentity(identity);
  const hash = await digest("subject",identity.subject);
  const acceptanceId = crypto.randomUUID();
  const update = db.prepare(`UPDATE mp_beta_access SET acceptance_id=?,user_id=?,accepted_at=?,policy_version=?
    WHERE id=? AND subject_hash=? AND revoked_at IS NULL AND (user_id IS NULL OR user_id=?)
    AND (policy_version IS NULL OR policy_version<>?) AND (id='owner' OR accepted_at IS NOT NULL OR expires_at>?)
    AND EXISTS(SELECT 1 FROM mp_users WHERE id=? AND status='ACTIVE')`)
    .bind(acceptanceId,actor.id,now,version,identity.inviteId,hash,actor.id,version,now,actor.id);
  // A single atomic transition. Replaying acceptance cannot reinstate a removed role.
  const grant = db.prepare(`INSERT OR IGNORE INTO mp_user_roles(user_id,role)
    SELECT ?,role FROM (SELECT 'admin' AS role UNION ALL SELECT 'safety')
    WHERE ?='owner' AND EXISTS(SELECT 1 FROM mp_beta_access WHERE acceptance_id=? AND id='owner'
      AND subject_hash=? AND user_id=? AND revoked_at IS NULL)`)
    .bind(actor.id,identity.inviteId,acceptanceId,hash,actor.id);
  const audit = db.prepare(`INSERT INTO mp_audit_events SELECT ?,?,?,?, ?,?
    WHERE EXISTS(SELECT 1 FROM mp_beta_access WHERE id=? AND user_id=? AND acceptance_id=? AND revoked_at IS NULL)`)
    .bind(crypto.randomUUID(),actor.id,actor.id,"beta-accepted",JSON.stringify({version,owner}),now,identity.inviteId,actor.id,acceptanceId);
  const [saved] = await db.batch([update,grant,audit]);
  need(saved.meta.changes === 1, "ACCESS_CHANGED",expired,409);
  return { accepted:true };
}

export async function invitations({db,config,service,actor,clock = Date.now}, action, payload = {}) {
  await service.authorize(actor,["admin"],true);
  need(inviteOnly(config),"FORBIDDEN","Private beta management is unavailable.",403);
  const now = clock();
  if (action === "beta-invites") {
    const rows = await db.prepare(`SELECT id,created_at,accepted_at,expires_at FROM mp_beta_access
      WHERE id!='owner' AND revoked_at IS NULL AND (accepted_at IS NOT NULL OR expires_at>?)
      ORDER BY created_at DESC,id LIMIT 101 OFFSET ?`).bind(now,queueOffset(payload.page)).all();
    return { entries: rows.results.slice(0,100), more:rows.results.length>100, safetyContact: config.MARKETPLACE_SAFETY_EMAIL };
  }
  if (action === "beta-revoke") {
    need(typeof payload.id === "string" && payload.id !== "owner","VALIDATION","Choose a member invitation.",400);
    const revokeId = crypto.randomUUID();
    const [changed] = await db.batch([
      db.prepare(`UPDATE mp_beta_access SET revoked_at=?,revocation_id=?,email_hash=NULL,subject_hash=NULL
        WHERE id=? AND id!='owner' AND revoked_at IS NULL`).bind(now,revokeId,payload.id),
      db.prepare(`UPDATE mp_auth_sessions SET revoked_at=? WHERE revoked_at IS NULL AND subject IN
        (SELECT provider_subject FROM mp_users WHERE id=(SELECT user_id FROM mp_beta_access WHERE revocation_id=?))`).bind(now,revokeId),
      db.prepare(`UPDATE mp_host_presence SET available=0 WHERE host_id=(SELECT user_id FROM mp_beta_access WHERE revocation_id=?)`).bind(revokeId),
      db.prepare(`INSERT INTO mp_audit_events SELECT ?,?,?,'beta-revoked','{}',? WHERE EXISTS
        (SELECT 1 FROM mp_beta_access WHERE revocation_id=?)`).bind(revokeId,actor.id,payload.id,now,revokeId),
    ]);
    // D1 may count trigger writes when it withdraws a host review.
    need(changed.meta.changes>0,"NOT_FOUND","Invitation is no longer active.",404);
    return { revoked:true };
  }
  need(action === "beta-invite","VALIDATION","Choose an invitation action.",400);
  const email = address(payload.email);
  need(valid(email) && email!==ownerAddress(config),"VALIDATION","Enter a member email address.",400);
  const hash = await digest("address",email);
  const id = crypto.randomUUID();
  await db.batch([
    db.prepare(`UPDATE mp_beta_access SET revoked_at=?,email_hash=NULL,subject_hash=NULL
      WHERE email_hash=? AND accepted_at IS NULL AND expires_at<=? AND revoked_at IS NULL AND id!='owner'`).bind(now,hash,now),
    db.prepare(`INSERT OR IGNORE INTO mp_beta_access(id,email_hash,created_at,expires_at,inviter_id)
      VALUES(?,?,?,?,?)`).bind(id,hash,now,now+week,actor.id),
    db.prepare(`INSERT INTO mp_audit_events SELECT ?,?,?,'beta-invited','{}',?
      WHERE EXISTS(SELECT 1 FROM mp_beta_access WHERE id=?)`).bind(crypto.randomUUID(),actor.id,id,now,id),
  ]);
  const row=await db.prepare("SELECT id,expires_at FROM mp_beta_access WHERE email_hash=? AND revoked_at IS NULL").bind(hash).first();
  need(row,"INVITE_FAILED","Try adding this invitation again.",409);
  return row;
}
