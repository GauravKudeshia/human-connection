import { requireCondition as need, text } from "./errors.mjs";
import { WALLET_PRICE_POLICY, safeWalletRate } from "./pricing.mjs";

export const DEFAULT_MILESTONE_USAGE_MS = 300_000;
const { starterRateCents, establishedRateCents } = WALLET_PRICE_POLICY;
const starter = Object.freeze({ tier: "STARTER", rateCents: starterRateCents });
const queuePageSize = 10;
const milestones = Object.freeze({ ESTABLISHED: 400, ELITE: 1000 });

export const pricingTierReads = new Set([
  "host-pricing", "pricing-applications", "pricing-review-integrity", "pricing-appeals",
]);
export const pricingTierActions = new Set([
  "pricing-apply", "pricing-decision", "pricing-set-rate", "pricing-suspend",
  "pricing-integrity", "pricing-appeal", "pricing-appeal-decision",
]);

const activeRole = (role) => `EXISTS(
  SELECT 1 FROM mp_users current_user JOIN mp_user_roles current_role ON current_role.user_id=current_user.id
  WHERE current_user.id=? AND current_user.status='ACTIVE' AND current_role.role='${role}'
)`;

const currentRevision = `SELECT tier FROM mp_simulated_host_rates
  WHERE host_id=h.user_id ORDER BY revision DESC LIMIT 1`;
const approvedHost = `h.status='APPROVED'
  AND EXISTS(SELECT 1 FROM mp_users WHERE id=h.user_id AND status='ACTIVE')
  AND EXISTS(SELECT 1 FROM mp_user_roles WHERE user_id=h.user_id AND role='host')
  AND EXISTS(SELECT 1 FROM mp_host_verifications
    WHERE user_id=h.user_id AND status='VERIFIED' AND adult_verified=1
      AND jurisdiction='US' AND payout_status='ELIGIBLE')`;

export const walletReviewCharge = `EXISTS(
  SELECT 1 FROM mp_wallet_calls paid_call WHERE paid_call.booking_id=b.id AND paid_call.status='ENDED'
    AND paid_call.customer_id=b.customer_id AND paid_call.host_id=b.host_id
    AND paid_call.usage_ms>0 AND paid_call.charge_cents>0 AND paid_call.charge_cents=(
      SELECT SUM(usage.amount_cents) FROM mp_wallet_ledger usage
      WHERE usage.booking_id=b.id AND usage.customer_id=b.customer_id AND usage.kind='USAGE')
    AND NOT EXISTS(SELECT 1 FROM mp_wallet_ledger reversal
      WHERE reversal.booking_id=b.id AND reversal.kind='SERVICE_REFUND' AND reversal.amount_cents>0)
)`;

const integrityAccepted = `COALESCE((SELECT action FROM mp_simulated_review_integrity
  WHERE booking_id=b.id ORDER BY revision DESC LIMIT 1),'RESTORE')='RESTORE'`;

const paidReviewRows = (hostFilter) => `FROM mp_bookings b
  JOIN mp_wallet_calls w ON w.booking_id=b.id
  JOIN mp_reviews r ON r.booking_id=b.id AND r.customer_id=b.customer_id
  JOIN mp_review_details d ON d.booking_id=r.booking_id
  WHERE ${hostFilter} AND b.host_id<>b.customer_id AND b.status='COMPLETED'
    AND w.usage_ms>=? AND r.rating IS NOT NULL AND d.comfort_rating IS NOT NULL
    AND ${walletReviewCharge} AND ${integrityAccepted}`;

const canHostApply = `EXISTS(
  SELECT 1 FROM mp_host_profiles h WHERE h.user_id=? AND ${approvedHost}
    AND COALESCE((${currentRevision}),'STARTER') NOT IN (?, 'ELITE')
)`;

const selectReviews = `SELECT COUNT(*) eligibleReviews,
  COALESCE(SUM(r.rating+d.comfort_rating),0) scoreTotal,
  AVG(r.rating) averageConversationQuality,AVG(d.comfort_rating) averageComfortRespect
  ${paidReviewRows("b.host_id=?")}`;

function progression(review) {
  const { eligibleReviews, scoreTotal } = review;
  return {
    reviews: {
      eligibleReviews,
      averageRating: eligibleReviews ? scoreTotal / (eligibleReviews * 2) : null,
      averageConversationQuality: review.averageConversationQuality,
      averageComfortRespect: review.averageComfortRespect,
    },
    eligibility: {
      ESTABLISHED: eligibleReviews >= milestones.ESTABLISHED,
      ELITE: eligibleReviews >= milestones.ELITE && scoreTotal * 5 >= eligibleReviews * 48,
    },
  };
}

export async function currentHostRate(db, hostId) {
  return await db.prepare(
    "SELECT tier,rate_cents rateCents FROM mp_simulated_host_rates WHERE host_id=? ORDER BY revision DESC LIMIT 1",
  ).bind(hostId).first() || starter;
}

export async function currentHostRatesForHosts(db, hostIds) {
  const { results } = await db.prepare(
    `SELECT r.host_id,r.tier,r.rate_cents AS rateCents FROM json_each(?) hosts
     JOIN mp_simulated_host_rates r ON r.revision=(SELECT revision FROM mp_simulated_host_rates
       WHERE host_id=hosts.value ORDER BY revision DESC LIMIT 1)`,
  ).bind(JSON.stringify(hostIds)).all();
  const rates = new Map(hostIds.map((hostId) => [hostId, starter]));
  for (const { host_id, ...rate } of results) rates.set(host_id, rate);
  return rates;
}

export async function simulatedReviewStatisticsForHosts(db, hostIds) {
  const { results } = await db.prepare(
    `SELECT b.host_id,COUNT(*) eligibleReviews,AVG(r.rating) averageConversationQuality,
      AVG(d.comfort_rating) averageComfortRespect,AVG((r.rating+d.comfort_rating)/2.0) averageRating
     ${paidReviewRows("b.host_id IN (SELECT value FROM json_each(?))")}
     GROUP BY b.host_id`,
  ).bind(JSON.stringify(hostIds), 1).all();
  const statistics = new Map(hostIds.map((hostId) => [hostId, {
    eligibleReviews: 0, averageConversationQuality: null,
    averageComfortRespect: null, averageRating: null,
  }]));
  for (const { host_id, ...totals } of results) statistics.set(host_id, totals);
  return statistics;
}

export async function simulatedReviewStatistics(db, hostId) {
  return (await simulatedReviewStatisticsForHosts(db, [hostId])).get(hostId);
}

export function createPricingTiers(db, { authorize, clock = Date.now, minimumUsageMs = DEFAULT_MILESTONE_USAGE_MS }) {
  if (!Number.isSafeInteger(minimumUsageMs) || minimumUsageMs < 1)
    throw new Error("Invalid review milestone duration.");
  const sql = (query, ...values) => db.prepare(query).bind(...values);
  const all = async (query, ...values) => (await sql(query, ...values).all()).results;
  const progressFor = async (hostId) => progression(await sql(selectReviews, hostId, minimumUsageMs).first());
  const requiredReviews = `EXISTS(
    SELECT 1 FROM (${selectReviews}) progress
    WHERE eligibleReviews>=? AND (?='ESTABLISHED' OR scoreTotal*5>=eligibleReviews*48)
  )`;
  const requiredReviewParameters = (hostId, tier) => [hostId, minimumUsageMs, milestones[tier], tier];
  const fields = `id,host_id hostId,tier,status,decision_reason reason,
    created_at createdAt,decision_at decidedAt`;
  const appealFields = `id,host_id hostId,subject_id subjectId,kind,status,
    reason,decision_reason decisionReason,created_at createdAt,decision_at decidedAt`;
  const lookup = (id) => sql(`SELECT ${fields} FROM mp_simulated_pricing_applications WHERE id=?`, id).first();
  const audit = (marker, actor, subject, action, details, rule, ...bindings) =>
    sql(`INSERT INTO mp_audit_events SELECT ?,?,?,?,?,? WHERE ${rule}`,
      marker, actor.id, subject, action, JSON.stringify(details), clock(), ...bindings);
  const eventExists = "EXISTS(SELECT 1 FROM mp_audit_events WHERE id=?)";
  const alert = (marker, kind, subject) =>
    sql(`INSERT OR IGNORE INTO mp_operator_alerts(id,kind,subject_id,created_at)
      SELECT ?,?,?,? WHERE ${eventExists}`, crypto.randomUUID(), kind, subject, clock(), marker);
  const notifyAdmins = (marker, kind, subject, hostId) =>
    sql(`INSERT OR IGNORE INTO mp_notifications(id,user_id,kind,available_at,created_at)
      SELECT 'alert:'||a.id||':'||u.id,u.id,'operations_alert',?,?
      FROM mp_operator_alerts a JOIN mp_user_roles r ON r.role='admin'
      JOIN mp_users u ON u.id=r.user_id AND u.status='ACTIVE'
      WHERE a.kind=? AND a.subject_id=? AND u.id<>? AND ${eventExists}`,
      clock(), clock(), kind, subject, hostId, marker);
  const closeAlert = (marker, kind, subject) =>
    sql(`UPDATE mp_operator_alerts SET resolved_at=? WHERE kind=? AND subject_id=? AND ${eventExists}`,
      clock(), kind, subject, marker);

  async function hostProgress(hostId) {
    const [rate, progress, newApplications, history, appeals, exclusions, approved] = await Promise.all([
      currentHostRate(db, hostId),
      progressFor(hostId),
      all(`SELECT ${fields} FROM mp_simulated_pricing_applications
        WHERE host_id=? ORDER BY created_at DESC,rowid DESC LIMIT 50`, hostId),
      all(`SELECT id,tier,rate_cents rateCents,action,reason,effective_at effectiveAt
        FROM mp_simulated_host_rates WHERE host_id=? ORDER BY revision DESC LIMIT 100`, hostId),
      all(`SELECT ${appealFields} FROM mp_simulated_pricing_appeals WHERE host_id=?
        ORDER BY created_at DESC,rowid DESC LIMIT 50`, hostId),
      all(`SELECT i.id,i.booking_id bookingId,i.reason,i.created_at createdAt
        FROM mp_simulated_review_integrity i JOIN mp_bookings b ON b.id=i.booking_id
        WHERE b.host_id=? AND i.action='EXCLUDE' AND i.revision=(
          SELECT MAX(revision) FROM mp_simulated_review_integrity WHERE booking_id=i.booking_id)
        ORDER BY i.revision DESC LIMIT 50`, hostId),
      sql(`SELECT 1 FROM mp_host_profiles h WHERE h.user_id=? AND ${approvedHost}`, hostId).first(),
    ]);
    return {
      ...rate,
      ...progress,
      mode: "simulated",
      minimumUsageMs,
      milestones,
      eligibility: {
        ESTABLISHED: Boolean(approved) && rate.tier === "STARTER" && progress.eligibility.ESTABLISHED,
        ELITE: Boolean(approved) && rate.tier !== "ELITE" && progress.eligibility.ELITE,
      },
      history,
      applications: newApplications,
      exclusions,
      appeals,
    };
  }

  async function integrityQueue(hostId, limit = 50) {
    const now = clock(), recent = now - 24 * 60 * 60_000;
    const items = await all(
      `WITH usage AS (
         SELECT b.id bookingId,b.customer_id customerId,w.usage_ms usageMs,w.ends_at endsAt,
           r.rating,d.comfort_rating comfortRating,r.created_at reviewedAt,
           (SELECT action FROM mp_simulated_review_integrity WHERE booking_id=b.id ORDER BY revision DESC LIMIT 1) decision,
           EXISTS(SELECT 1 FROM mp_wallet_ledger l WHERE l.booking_id=b.id AND l.kind='SERVICE_REFUND') reversed
         FROM mp_bookings b JOIN mp_wallet_calls w ON w.booking_id=b.id AND w.status='ENDED' AND w.charge_cents>0
         LEFT JOIN mp_reviews r ON r.booking_id=b.id AND r.customer_id=b.customer_id
         LEFT JOIN mp_review_details d ON d.booking_id=r.booking_id WHERE b.host_id=?
       ), recentReviewers AS (
         SELECT DISTINCT b.host_id hostId,b.customer_id customerId FROM mp_reviews r
         JOIN mp_bookings b ON b.id=r.booking_id AND b.customer_id=r.customer_id AND b.status='COMPLETED'
         JOIN mp_wallet_calls w ON w.booking_id=b.id AND w.status='ENDED' AND w.charge_cents>0
         WHERE r.created_at>=? AND b.customer_id IN (SELECT customerId FROM usage WHERE reviewedAt>=?)
       ), relatedReviewers AS (
         SELECT a.customerId,c.customerId relatedCustomerId FROM recentReviewers a
         JOIN recentReviewers c ON c.hostId=a.hostId AND c.customerId<>a.customerId
         GROUP BY a.customerId,c.customerId HAVING COUNT(*)>=3
       ), patterns AS (
         SELECT u.*,
           (u.reviewedAt>=? AND (SELECT COUNT(*) FROM usage WHERE reviewedAt>=?)>=20) rapidReviews,
           (u.reviewedAt>=? AND (SELECT COUNT(*) FROM usage x WHERE x.customerId=u.customerId
             AND x.reviewedAt>=? AND x.rating=u.rating AND x.comfortRating=u.comfortRating)>=4) repeatedScores,
           (u.endsAt>=? AND u.usageMs<? AND (SELECT COUNT(*) FROM usage x WHERE x.endsAt>=?
             AND x.customerId=u.customerId AND x.usageMs<?)>=4) repeatedShortCalls,
           (u.reviewedAt>=? AND (SELECT COUNT(*) FROM recentReviewers WHERE customerId=u.customerId)>=8) widespreadReviews,
           (u.reviewedAt>=? AND (SELECT COUNT(*) FROM relatedReviewers WHERE customerId=u.customerId)>=2) sharedHostPatterns
           FROM usage u
       )
       SELECT bookingId,usageMs,rating,comfortRating,reviewedAt,decision,
         reversed,rapidReviews,repeatedScores,repeatedShortCalls,widespreadReviews,sharedHostPatterns
       FROM patterns WHERE reversed OR rapidReviews OR repeatedScores OR repeatedShortCalls
         OR widespreadReviews OR sharedHostPatterns OR decision='EXCLUDE'
       ORDER BY decision IS 'EXCLUDE' DESC,reversed DESC,COALESCE(reviewedAt,endsAt) DESC,bookingId LIMIT ?`,
      hostId, recent, recent, recent, recent, recent, recent, recent, minimumUsageMs, recent, minimumUsageMs, recent, recent, limit,
    );
    return items.map(({ reversed, rapidReviews, repeatedScores, repeatedShortCalls, widespreadReviews, sharedHostPatterns, ...item }) => ({
      ...item,
      flags: [
        reversed && "Service charge reversed",
        rapidReviews && "Rapid review accumulation",
        repeatedScores && "Repeated scores from the same account",
        repeatedShortCalls && "Repeated short paid conversations",
        widespreadReviews && "One reviewing account active across many hosts",
        sharedHostPatterns && "Multiple accounts reviewed the same set of hosts in a short window",
      ].filter(Boolean),
    }));
  }

  async function read(actor, resource, id, filter = {}) {
    if (resource === "host-pricing") {
      await authorize(actor, ["host"]);
      return hostProgress(actor.id);
    }
    await authorize(actor, ["admin"], true);
    if (resource === "pricing-review-integrity") {
      const hostId = text(id, 128);
      need(hostId !== actor.id, "FORBIDDEN", "An independent administrator must review this host.", 403);
      return integrityQueue(hostId);
    }
    const page = filter.page ?? 0;
    need(Number.isInteger(page) && page >= 0 && page <= 10000, "VALIDATION", "Choose a valid pricing review page.", 400);
    if (resource === "pricing-appeals")
      return all(`SELECT ${appealFields} FROM mp_simulated_pricing_appeals
        WHERE host_id<>? ORDER BY status<>'PENDING',created_at,id LIMIT 50 OFFSET ?`, actor.id, page * 50);
    need(resource === "pricing-applications", "NOT_FOUND", "Pricing resource unavailable.", 404);
    const queue = await all(
      `SELECT ${fields},(SELECT display_name FROM mp_host_profiles WHERE user_id=host_id) hostName
       FROM mp_simulated_pricing_applications WHERE host_id<>?
       ORDER BY status<>'PENDING',created_at,id LIMIT ? OFFSET ?`, actor.id, queuePageSize, page * queuePageSize,
    );
    // Keep queue reads bounded. Inspect individual cases for their underlying review records.
    const flagged = [];
    for (const entry of queue) {
      const [{ reviews }, cases, safety] = await Promise.all([
        progressFor(entry.hostId),
        integrityQueue(entry.hostId, 10),
        sql(`SELECT COUNT(*) total FROM mp_safety_reports WHERE reported_id=? AND status<>'CLOSED'`, entry.hostId).first(),
      ]);
      flagged.push({
        ...entry, ...reviews, mode: "simulated", openSafetyReports: safety.total,
        flags: [...new Set(cases.flatMap((item) => item.flags))],
      });
    }
    return flagged;
  }

  async function apply(actor, { tier }, key) {
    await authorize(actor, ["host"]);
    need(Object.hasOwn(milestones, tier), "VALIDATION", "Choose Established or Elite.", 400);
    const id = crypto.randomUUID(), now = clock();
    const keyMatch = "SELECT id,tier,status FROM mp_simulated_pricing_applications WHERE host_id=? AND request_key=?";
    const previous = await sql(keyMatch, actor.id, key).first();
    if (previous) {
      need(previous.tier === tier, "KEY_REUSED", "This request key belongs to a different application.");
      return { ...previous, replayed: true };
    }
    const [created] = await db.batch([
      sql(`INSERT OR IGNORE INTO mp_simulated_pricing_applications(id,host_id,tier,request_key,created_at)
        SELECT ?,?,?,?,? WHERE ${canHostApply} AND ${requiredReviews}`,
        id, actor.id, tier, key, now, actor.id, tier, ...requiredReviewParameters(actor.id, tier)),
      audit(id, actor, actor.id, "simulated-pricing-application", { tier },
        "EXISTS(SELECT 1 FROM mp_simulated_pricing_applications WHERE id=?)", id),
      alert(id, "simulated_pricing_application", id),
      notifyAdmins(id, "simulated_pricing_application", id, actor.id),
    ]);
    const saved = await sql(keyMatch, actor.id, key).first();
    need(saved, "INVALID_STATE", "The host does not currently qualify or already has a pending application.");
    need(saved.tier === tier, "KEY_REUSED", "This request key belongs to a different application.");
    return { ...saved, replayed: !created.meta.changes };
  }

  async function decide(actor, { applicationId, decision, reason }) {
    await authorize(actor, ["admin"], true);
    const id = text(applicationId, 128);
    const note = text(reason, 1000);
    need(["APPROVED", "DENIED"].includes(decision), "VALIDATION", "Choose an approval or denial.", 400);
    const item = await lookup(id);
    need(item && item.hostId !== actor.id, "NOT_FOUND", "Application unavailable.", 404);
    const marker = crypto.randomUUID(), now = clock();
    const approving = decision === "APPROVED";
    const rate = item.tier === "ESTABLISHED" ? "?" : `COALESCE((
      SELECT rate_cents FROM mp_simulated_host_rates WHERE host_id=? ORDER BY revision DESC LIMIT 1),?)`;
    const rateParameters = item.tier === "ESTABLISHED" ? [establishedRateCents] : [item.hostId, starterRateCents];
    const statements = [
      audit(marker, actor, id, "simulated-pricing-decision", { decision, reason: note },
        `EXISTS(SELECT 1 FROM mp_simulated_pricing_applications WHERE id=? AND status='PENDING')
          AND ${activeRole("admin")}
          ${approving ? `AND ${canHostApply} AND ${requiredReviews}` : ""}`,
        id, actor.id, ...(approving ? [item.hostId, item.tier, ...requiredReviewParameters(item.hostId, item.tier)] : [])),
      sql(`UPDATE mp_simulated_pricing_applications SET status=?,reviewer_id=?,decision_reason=?,decision_at=?
        WHERE id=? AND ${eventExists}`, decision, actor.id, note, now, id, marker),
      closeAlert(marker, "simulated_pricing_application", id),
    ];
    if (approving) statements.push(sql(
      `INSERT INTO mp_simulated_host_rates(id,host_id,tier,rate_cents,actor_id,request_key,action,reason,effective_at)
       SELECT ?,?,?,${rate},?,?,'APPROVED',?,? WHERE ${eventExists}`,
      marker, item.hostId, item.tier, ...rateParameters, actor.id, id, note, now, marker,
    ));
    const [result] = await db.batch(statements);
    need(result.meta.changes, "INVALID_STATE", "This application has changed or approval requirements are unmet.");
    return lookup(id);
  }

  async function setRate(actor, { rateCents }, key) {
    await authorize(actor, ["host"]);
    need(safeWalletRate(rateCents), "VALIDATION", "Enter a positive USD price in whole cents.", 400);
    const marker = crypto.randomUUID();
    await sql(
      `INSERT OR IGNORE INTO mp_simulated_host_rates(id,host_id,tier,rate_cents,actor_id,request_key,action,effective_at)
       SELECT ?,h.user_id,'ELITE',?,h.user_id,?,'ELITE_RATE',? FROM mp_host_profiles h
       WHERE h.user_id=? AND ${approvedHost} AND (${currentRevision})='ELITE'`,
      marker, rateCents, key, clock(), actor.id,
    ).run();
    const saved = await sql(`SELECT tier,rate_cents rateCents FROM mp_simulated_host_rates
      WHERE actor_id=? AND request_key=? AND action='ELITE_RATE'`, actor.id, key).first();
    need(saved, "FORBIDDEN", "Only an approved Elite host can set a custom simulated rate.", 403);
    need(saved.rateCents === rateCents, "KEY_REUSED", "This request key belongs to a different rate.");
    return saved;
  }

  async function suspend(actor, { hostId, reason }, key) {
    await authorize(actor, ["admin"], true);
    hostId = text(hostId, 128);
    const note = text(reason, 1000);
    need(hostId !== actor.id, "FORBIDDEN", "An independent administrator must make this decision.", 403);
    const marker = crypto.randomUUID();
    await sql(
      `INSERT OR IGNORE INTO mp_simulated_host_rates(id,host_id,tier,rate_cents,actor_id,request_key,action,reason,effective_at)
       SELECT ?,h.user_id,'STARTER',?,?,?,'SUSPENDED',?,? FROM mp_host_profiles h
       WHERE h.user_id=? AND (${currentRevision}) IN ('ESTABLISHED','ELITE') AND ${activeRole("admin")}`,
      marker, starterRateCents, actor.id, key, note, clock(), hostId, actor.id,
    ).run();
    const saved = await sql(`SELECT id,host_id hostId,tier,reason FROM mp_simulated_host_rates
      WHERE actor_id=? AND request_key=? AND action='SUSPENDED'`, actor.id, key).first();
    need(saved, "INVALID_STATE", "There is no active pricing privilege to suspend.");
    need(saved.hostId === hostId && saved.reason === note, "KEY_REUSED", "This request key belongs to a different suspension.");
    return saved;
  }

  async function reviewIntegrity(actor, { bookingId, decision, reason }) {
    await authorize(actor, ["admin"], true);
    const id = text(bookingId, 128);
    const note = text(reason, 1000);
    need(["EXCLUDE", "RESTORE"].includes(decision), "VALIDATION", "Choose an integrity decision.", 400);
    const result = await sql(
      `INSERT INTO mp_simulated_review_integrity(id,booking_id,action,reviewer_id,reason,created_at)
       SELECT ?,b.id,?,?,?,? FROM mp_bookings b JOIN mp_reviews r
         ON r.booking_id=b.id AND r.customer_id=b.customer_id
       WHERE b.id=? AND b.customer_id<>? AND b.host_id<>? AND ${walletReviewCharge}
         AND ${activeRole("admin")} AND COALESCE((SELECT action FROM mp_simulated_review_integrity
           WHERE booking_id=b.id ORDER BY revision DESC LIMIT 1),'RESTORE')<>?`,
      crypto.randomUUID(), decision, actor.id, note, clock(), id, actor.id, actor.id, actor.id, decision,
    ).run();
    need(result.meta.changes, "INVALID_STATE", "The review has changed or is unavailable for this decision.");
    return { decision };
  }

  const appealSubjects = {
    APPLICATION: `SELECT reviewer_id reviewerId FROM mp_simulated_pricing_applications
      WHERE id=? AND host_id=? AND status='DENIED'`,
    SUSPENSION: `SELECT actor_id reviewerId FROM mp_simulated_host_rates
      WHERE id=? AND host_id=? AND action='SUSPENDED' AND revision=(
        SELECT MAX(revision) FROM mp_simulated_host_rates WHERE host_id=mp_simulated_host_rates.host_id)`,
    REVIEW: `SELECT i.reviewer_id reviewerId FROM mp_simulated_review_integrity i JOIN mp_bookings b ON b.id=i.booking_id
      WHERE i.id=? AND b.host_id=? AND i.action='EXCLUDE' AND i.revision=(
        SELECT MAX(revision) FROM mp_simulated_review_integrity WHERE booking_id=i.booking_id)`,
  };

  async function appeal(actor, { subjectId, kind, reason }, key) {
    await authorize(actor, ["host"]);
    const subject = text(subjectId, 128), note = text(reason, 1000);
    need(Object.hasOwn(appealSubjects, kind), "VALIDATION", "Choose a pricing decision to appeal.", 400);
    const marker = crypto.randomUUID();
    const [added] = await db.batch([
      sql(`INSERT OR IGNORE INTO mp_simulated_pricing_appeals(id,host_id,subject_id,kind,reason,request_key,created_at)
        SELECT ?,?,?,?,?,?,? WHERE EXISTS(${appealSubjects[kind]}) AND ${activeRole("host")}`,
        marker, actor.id, subject, kind, note, key, clock(), subject, actor.id, actor.id),
      audit(marker, actor, subject, "simulated-pricing-appeal", { kind },
        "EXISTS(SELECT 1 FROM mp_simulated_pricing_appeals WHERE id=?)", marker),
      alert(marker, "simulated_pricing_appeal", marker),
      notifyAdmins(marker, "simulated_pricing_appeal", marker, actor.id),
    ]);
    const saved = await sql(`SELECT ${appealFields} FROM mp_simulated_pricing_appeals
      WHERE host_id=? AND request_key=?`, actor.id, key).first();
    need(saved, "INVALID_STATE", "This decision is unavailable or already appealed.");
    need(saved.subjectId === subject && saved.kind === kind && saved.reason === note,
      "KEY_REUSED", "This request key belongs to a different appeal.");
    return { ...saved, replayed: !added.meta.changes };
  }

  async function decideAppeal(actor, { appealId, decision, reason }) {
    await authorize(actor, ["admin"], true);
    const id = text(appealId, 128), note = text(reason, 1000);
    need(["APPROVED", "DENIED"].includes(decision), "VALIDATION", "Choose an appeal decision.", 400);
    const item = await sql(`SELECT ${appealFields} FROM mp_simulated_pricing_appeals WHERE id=?`, id).first();
    need(item && item.hostId !== actor.id, "NOT_FOUND", "Appeal unavailable.", 404);
    const original = await sql(appealSubjects[item.kind], item.subjectId, item.hostId).first();
    need(original && original.reviewerId !== actor.id, "FORBIDDEN", "An independent administrator must decide the appeal.", 403);
    const marker = crypto.randomUUID(), now = clock();
    const followUp = decision === "APPROVED" && item.kind === "APPLICATION"
      ? "AND NOT EXISTS(SELECT 1 FROM mp_simulated_pricing_applications WHERE host_id=? AND status='PENDING')"
      : "";
    const statements = [
      audit(marker, actor, id, "simulated-pricing-appeal-decision", { decision, reason: note },
        `EXISTS(SELECT 1 FROM mp_simulated_pricing_appeals WHERE id=? AND status='PENDING')
         AND EXISTS(${appealSubjects[item.kind]}) AND ${activeRole("admin")} ${followUp}`,
        id, item.subjectId, item.hostId, actor.id, ...(followUp ? [item.hostId] : [])),
      sql(`UPDATE mp_simulated_pricing_appeals SET status=?,reviewer_id=?,decision_reason=?,decision_at=?
        WHERE id=? AND ${eventExists}`, decision, actor.id, note, now, id, marker),
      closeAlert(marker, "simulated_pricing_appeal", id),
    ];
    if (decision === "APPROVED" && item.kind === "APPLICATION") {
      statements.push(
        sql(`UPDATE mp_simulated_pricing_applications SET status='PENDING',reviewer_id=NULL,decision_reason=NULL,decision_at=NULL
          WHERE id=? AND ${eventExists}`, item.subjectId, marker),
        sql(`UPDATE mp_operator_alerts SET resolved_at=NULL WHERE kind='simulated_pricing_application'
          AND subject_id=? AND ${eventExists}`, item.subjectId, marker),
      );
    }
    if (decision === "APPROVED" && item.kind === "REVIEW") statements.push(sql(
      `INSERT INTO mp_simulated_review_integrity(id,booking_id,action,reviewer_id,reason,created_at)
       SELECT ?,booking_id,'RESTORE',?,?,? FROM mp_simulated_review_integrity WHERE id=? AND ${eventExists}`,
      marker, actor.id, note, now, item.subjectId, marker,
    ));
    if (decision === "APPROVED" && item.kind === "SUSPENSION") {
      const prior = await sql(`SELECT tier,rate_cents rateCents FROM mp_simulated_host_rates
        WHERE host_id=? AND revision<(SELECT revision FROM mp_simulated_host_rates WHERE id=?)
        ORDER BY revision DESC LIMIT 1`, item.hostId, item.subjectId).first();
      need(prior && Object.hasOwn(milestones, prior.tier), "INVALID_STATE", "Previous approved rate unavailable.");
      // A successful appeal still requires the host to meet the current objective criteria.
      statements[0] = audit(marker, actor, id, "simulated-pricing-appeal-decision", { decision, reason: note },
        `EXISTS(SELECT 1 FROM mp_simulated_pricing_appeals WHERE id=? AND status='PENDING')
         AND EXISTS(${appealSubjects.SUSPENSION}) AND ${activeRole("admin")}
         AND ${canHostApply} AND ${requiredReviews}`,
        id, item.subjectId, item.hostId, actor.id, item.hostId, prior.tier, ...requiredReviewParameters(item.hostId, prior.tier));
      statements.push(sql(
        `INSERT INTO mp_simulated_host_rates(id,host_id,tier,rate_cents,actor_id,request_key,action,reason,effective_at)
         SELECT ?,?,?,?,?,?,'REINSTATED',?,? WHERE ${eventExists}`,
        marker, item.hostId, prior.tier, prior.rateCents, actor.id, id, note, now, marker,
      ));
    }
    const [result] = await db.batch(statements);
    need(result.meta.changes, "INVALID_STATE", "This appeal changed or approval requirements are unmet.");
    return { status: decision };
  }

  async function act(actor, action, payload, requestKey) {
    switch (action) {
      case "pricing-apply": return apply(actor, payload, text(requestKey, 128));
      case "pricing-decision": return decide(actor, payload);
      case "pricing-set-rate": return setRate(actor, payload, text(requestKey, 128));
      case "pricing-suspend": return suspend(actor, payload, text(requestKey, 128));
      case "pricing-integrity": return reviewIntegrity(actor, payload);
      case "pricing-appeal": return appeal(actor, payload, text(requestKey, 128));
      case "pricing-appeal-decision": return decideAppeal(actor, payload);
      default: need(false, "NOT_FOUND", "Pricing action unavailable.", 404);
    }
  }
  return { read, act };
}
