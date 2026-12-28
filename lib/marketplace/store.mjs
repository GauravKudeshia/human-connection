import { activities, activityRounds } from "../activities.mjs";
import { readTurn, recordTurn } from "./shared-turns.mjs";
import { version as betaVersion } from "./beta-access.mjs";
import { stylesFor } from "../catalog.mjs";
import { fingerprint } from "../fingerprint.mjs";
import { BETA_PRICE_POLICY, quoteFor as defaultQuoteFor, walletQuoteFor, WALLET_PRICE_POLICY } from "./pricing.mjs";
import { currentHostRate } from "./pricing-tiers.mjs";
import { MarketplaceError, requireCondition, text } from "./errors.mjs";
import { assertIdentityAvailable } from "./privacy.mjs";
import { eligibleReviewCharge, createReviewService } from "./reviews.mjs";
import {
  supplyFor,
  hostInterestsSql,
  hostLanguageRows,
  hostSearch,
  normalizedLanguageSql,

} from "./supply.mjs";
import {
  scheduledAvailability,
  scheduledAvailabilityArgs,
  scheduledKeyPrefix,
} from "./scheduling.mjs";
import { normalizeHostInterests } from "./host-interests.mjs";
import {
  languageName,
  normalizeHostLanguages,
  normalizeLanguageTag,
} from "../conversation-languages.mjs";

const experiences = ["laugh", "hear", "distract"];
const activeStates = ["REQUESTED", "ACCEPTED", "READY", "LIVE"];
const presenceLifetime = 45000;
const BETA_QUOTE_TTL = BETA_PRICE_POLICY.quoteTtlMs;
const id = () => crypto.randomUUID();
const requireValue = (condition, message) =>
  requireCondition(condition, "VALIDATION", message, 400);
const uuid = (value) => text(value, 128);
const unclaimed =
  " AND NOT EXISTS(SELECT 1 FROM mp_host_claims WHERE host_id=h.user_id)";
const freshPresence = "p.available=1 AND p.last_seen_at>=? AND p.last_seen_at<=?";
const unclaimedNow = ` AND NOT EXISTS(
 SELECT 1 FROM mp_host_claims x JOIN mp_bookings claimed ON claimed.id=x.booking_id
 WHERE x.host_id=h.user_id AND x.expires_at>?
 AND claimed.status IN ('REQUESTED','ACCEPTED','READY','LIVE'))`;
const eligibilityQuery = ({ supplyJoins, approvedSupply }) => supplyJoins + `
 JOIN mp_host_presence p ON p.host_id=h.user_id
 WHERE ${approvedSupply} AND c.experience=? AND c.expires_at>?
 AND EXISTS(SELECT 1 FROM ${hostLanguageRows} WHERE ${normalizedLanguageSql}=?)
 AND EXISTS(SELECT 1 FROM json_each(h.formats) WHERE value=?)
 AND ${freshPresence}
 AND h.user_id<>?
 AND NOT EXISTS(SELECT 1 FROM mp_blocks WHERE (owner_id=? AND blocked_id=h.user_id) OR (owner_id=h.user_id AND blocked_id=?))
 AND EXISTS(SELECT 1 FROM mp_users customer WHERE customer.id=? AND customer.status='ACTIVE')` +
  unclaimed;

// All methods use a D1-compatible connection. HTTP authentication supplies actors.
export function createMarketplace(
  db,
  { clock = Date.now, quoteFor = defaultQuoteFor, walletSimulation = false, isolatedReview = false } = {},
) {
  const privateBeta = isolatedReview === true && walletSimulation === true;
  const supply = supplyFor(privateBeta);
  const { supplyJoins, approvedSupply } = supply;
  const eligibleSql = eligibilityQuery(supply);
  const authenticatedActors = new WeakSet();
  const sql = (query, ...args) => db.prepare(query).bind(...args);
  const first = (query, ...args) => sql(query, ...args).first();
  const all = async (query, ...args) =>
    (await sql(query, ...args).all()).results;
  const reviews = createReviewService(db, { authorize, clock });
  function event(actor, subjectId, action, details = {}) {
    return sql(
      "INSERT INTO mp_audit_events VALUES(?,?,?,?,?,?)",
      id(),
      actor?.id || null,
      subjectId,
      action,
      JSON.stringify(details),
      clock(),
    );
  }
  async function authorize(actor, roles = [], stepUp = false) {
    requireCondition(
      actor && authenticatedActors.has(actor),
      "UNAUTHENTICATED",
      "A verified session is required.",
      401,
    );
    const user = await first(
      "SELECT id,status FROM mp_users WHERE id=?",
      actor.id,
    );
    requireCondition(
      user?.status === "ACTIVE",
      "ACCOUNT_UNAVAILABLE",
      "This account is unavailable.",
      403,
    );
    const current = await all(
      "SELECT role FROM mp_user_roles WHERE user_id=?",
      actor.id,
    );
    const assigned = current.map((entry) => entry.role);
    requireCondition(
      !roles.length || roles.some((role) => assigned.includes(role)),
      "FORBIDDEN",
      "This action requires a different permission.",
      403,
    );
    requireCondition(
      !stepUp || actor.stepUp === true,
      "STEP_UP_REQUIRED",
      "A recent multi-factor sign-in is required.",
      403,
    );
    return assigned;
  }
  async function provisionIdentity(identity) {
    requireValue(
      identity &&
        typeof identity.subject === "string" &&
        identity.subject.length > 0,
      "A verified identity is required.",
    );
    const subjectHash = await assertIdentityAvailable(db, identity.subject);
    const proposed = id();
    const now = clock();
    await db.batch([
      sql(
        "INSERT INTO mp_users(id,provider_subject,display_name,created_at) SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM mp_privacy_subject_blocks WHERE subject_hash=?) ON CONFLICT(provider_subject) DO NOTHING",
        proposed,
        identity.subject,
        text(identity.displayName || "Member", 100),
        now,
        subjectHash,
      ),
      sql(
        "INSERT OR IGNORE INTO mp_user_roles(user_id,role) SELECT id,'customer' FROM mp_users WHERE provider_subject=? AND status='ACTIVE'",
        identity.subject,
      ),
    ]);
    const user = await first(
      "SELECT id,status FROM mp_users WHERE provider_subject=?",
      identity.subject,
    );
    requireCondition(
      user?.status === "ACTIVE",
      "ACCOUNT_UNAVAILABLE",
      "This account is unavailable.",
      403,
    );
    const roles = await all(
      "SELECT role FROM mp_user_roles WHERE user_id=?",
      user.id,
    );
    const actor = Object.freeze({
      id: user.id,
      roles: roles.map((entry) => entry.role),
      stepUp: identity.stepUp === true,
    });
    authenticatedActors.add(actor);
    return actor;
  }
  async function expire({ bookingId, actorId } = {}) {
    const now = clock();
    let scope = "";
    const scopeArgs = [];
    if (bookingId) {
      scope += " AND b.id=?";
      scopeArgs.push(bookingId);
    }
    if (actorId) {
      scope += " AND (b.customer_id=? OR b.host_id=?)";
      scopeArgs.push(actorId, actorId);
    }
    const due = "b.status IN ('REQUESTED','ACCEPTED','READY','LIVE') AND b.expires_at<=? AND NOT EXISTS(SELECT 1 FROM mp_wallet_calls w WHERE w.booking_id=b.id AND w.status<>'ENDED')" + scope;
    const dueArgs = [now, ...scopeArgs];
    if (scope && !(await first("SELECT 1 FROM mp_bookings b WHERE " + due + " LIMIT 1", ...dueArgs))) return;
    await db.batch([
      sql(
        `INSERT INTO mp_booking_events SELECT lower(hex(randomblob(16))),id,NULL,'expired',
        CASE WHEN status='LIVE' THEN 'FAILED_SERVICE' ELSE 'EXPIRED' END,?
        FROM mp_bookings b WHERE ${due}`,
        now,
        ...dueArgs,
      ),
      sql(
        `INSERT OR IGNORE INTO mp_refunds(id,booking_id,payment_id,reason,status,created_at,updated_at)
        SELECT lower(hex(randomblob(16))),b.id,p.id,'Reservation or session deadline passed. Review required.','OPEN',?,?
        FROM mp_bookings b JOIN mp_payments p ON p.booking_id=b.id
        WHERE ${due} AND p.status='CAPTURED'`,
        now,
        now,
        ...dueArgs,
      ),
      sql(
        `INSERT INTO mp_notifications(id,user_id,booking_id,kind,available_at,created_at)
        SELECT lower(hex(randomblob(16))),u.id,b.id,'booking_expired',?,?
        FROM mp_bookings b JOIN mp_users u ON u.id IN (b.customer_id,b.host_id) AND u.status='ACTIVE'
        WHERE b.status IN ('REQUESTED','ACCEPTED') AND b.expires_at<=?${scope}`,
        now,
        now,
        ...dueArgs,
      ),
      sql(
        `UPDATE mp_bookings AS b SET status=CASE WHEN status='LIVE' THEN 'FAILED_SERVICE' ELSE 'EXPIRED' END,updated_at=?
        WHERE ${due}`,
        now,
        ...dueArgs,
      ),
      sql(
        `DELETE FROM mp_host_claims WHERE (expires_at<=? OR booking_id IN
        (SELECT id FROM mp_bookings WHERE status NOT IN ('REQUESTED','ACCEPTED','READY','LIVE')))
        AND NOT EXISTS(SELECT 1 FROM mp_wallet_calls w WHERE w.booking_id=mp_host_claims.booking_id AND w.status<>'ENDED')` +
          (scope ? " AND EXISTS(SELECT 1 FROM mp_bookings b WHERE b.id=mp_host_claims.booking_id" + scope + ")" : ""),
        now,
        ...scopeArgs,
      ),
    ]);
  }
  async function booking(actor, bookingId) {
    const row = await first(
      "SELECT * FROM mp_bookings WHERE id=?",
      uuid(bookingId),
    );
    requireCondition(
      row && [row.customer_id, row.host_id].includes(actor.id),
      "NOT_FOUND",
      "Session not found.",
      404,
    );
    return row;
  }
  function eligibleArgs(actor, preferences) {
    const now = clock();
    return [
      preferences.experience,
      now,
      normalizeLanguageTag(preferences.language)?.toLowerCase() ?? "",
      preferences.format,
      now - presenceLifetime,
      now,
      actor.id,
      actor.id,
      actor.id,
      actor.id,
    ];
  }
  function preferences(value) {
    const language = normalizeLanguageTag(value.language);
    requireValue(
      experiences.includes(value.experience) &&
        [15, 30].includes(value.duration) &&
        ["audio", "video"].includes(value.format) &&
        language,
      "Choose an experience, duration, format and supported language.",
    );
    requireValue(
      !value.style ||
        stylesFor(value.experience).some((style) => style.id === value.style),
      "Choose a compatible style.",
    );
    return {
      experience: value.experience,
      duration: value.duration,
      format: value.format,
      language,
      style: value.style || null,
    };
  }
  async function reserve(actor, payload, key, scheduled = null) {
    requireValue(scheduled || !key.startsWith(scheduledKeyPrefix), "Choose a valid reservation key.");
    await authorize(actor, ["customer"]);
    const eligibility = await first(
      "SELECT policy_version FROM mp_customer_eligibility WHERE user_id=? AND adult=1 AND us=1",
      actor.id,
    );
    requireCondition(
      eligibility?.policy_version === "beta-2026-11",
      "ELIGIBILITY_REQUIRED",
      "Confirm adult, U.S. and current policy eligibility before booking.",
      403,
    );
    const choice = preferences(payload);
    const scheduledWalletQuote = scheduled?.wallet_quote ? JSON.parse(scheduled.wallet_quote) : null;
    if (scheduledWalletQuote)
      requireCondition(walletSimulation, "WALLET_DISABLED", "The simulated wallet is disabled.", 503);
    const fingerprintFor = (language) =>
      fingerprint(
        JSON.stringify({ ...choice, language, hostId: payload.hostId || null }),
      );
    const digest = fingerprintFor(choice.language);
    const matchesChoice = (stored) =>
      stored.fingerprint === digest ||
      (["English", "Spanish"].includes(stored.language) &&
        normalizeLanguageTag(stored.language) === choice.language &&
        stored.fingerprint === fingerprintFor(stored.language));
    const replay = await first(
      "SELECT * FROM mp_bookings WHERE customer_id=? AND request_key=?",
      actor.id,
      key,
    );
    if (replay) {
      requireCondition(
        matchesChoice(replay),
        "KEY_REUSED",
        "This request key belongs to different choices.",
      );
      return {
        booking: { ...replay, quote: JSON.parse(replay.quote) },
        replayed: true,
      };
    }
    const availableArgs = (now) => scheduledAvailabilityArgs(now, choice.duration, actor.id, scheduled?.id);
    let candidates = await all(
      "SELECT h.user_id,h.styles" + eligibleSql + scheduledAvailability,
      ...eligibleArgs(actor, choice),
      ...availableArgs(clock()),
    );
    if (payload.hostId)
      candidates = candidates.filter(
        (entry) => entry.user_id === payload.hostId,
      );
    if (Array.isArray(payload.excludeHostIds))
      candidates = candidates.filter(
        (entry) => !payload.excludeHostIds.includes(entry.user_id),
      );
    // Only host-accepted opportunities affect fairness. Customer retries/declines cannot inflate it.
    const counts = await all(
      "SELECT b.host_id,COUNT(DISTINCT b.id) count,MAX(b.created_at) last FROM mp_bookings b JOIN mp_booking_events e ON e.booking_id=b.id AND e.action='accept' WHERE b.created_at>=? GROUP BY b.host_id",
      clock() - 86400000,
    );
    const favourites = await all(
      "SELECT host_id FROM mp_favourites WHERE customer_id=?",
      actor.id,
    );
    const repeats = await all(
      "SELECT DISTINCT host_id FROM mp_bookings WHERE customer_id=? AND status='COMPLETED'",
      actor.id,
    );
    const preferred = (hostId) =>
      Number(favourites.some((f) => f.host_id === hostId)) +
      Number(repeats.some((f) => f.host_id === hostId));
    const countFor = (hostId) =>
      counts.find((entry) => entry.host_id === hostId) || { count: 0, last: 0 };
    candidates.sort(
      (a, b) =>
        Number(JSON.parse(b.styles).includes(choice.style)) -
          Number(JSON.parse(a.styles).includes(choice.style)) ||
        preferred(b.user_id) - preferred(a.user_id) ||
        countFor(a.user_id).count - countFor(b.user_id).count ||
        countFor(a.user_id).last - countFor(b.user_id).last ||
        a.user_id.localeCompare(b.user_id),
    );
    requireCondition(
      candidates.length,
      "NO_MATCH",
      "No eligible host is available for those choices.",
    );
    const hostId = candidates[0].user_id;
    const bookingId = id();
    const now = clock();
    const quote = scheduledWalletQuote
      ? { ...scheduledWalletQuote, id: id(), expiresAt: now + BETA_QUOTE_TTL }
      : walletSimulation && !scheduled
        ? walletQuoteFor({ ...choice, now }, await currentHostRate(db, hostId))
        : quoteFor({ ...choice, now });
    if (scheduled)
      requireCondition(
        (quote.rateCents ?? quote.totalCents) === scheduled.price_cents && quote.currency === scheduled.currency,
        "SCHEDULE_PRICE_CHANGED",
        "The test price changed. No charge was made. Cancel this reservation and choose another time.",
      );
    const expiresAt = now + 30000;
    const scheduledGuard = scheduled
      ? ` AND EXISTS(SELECT 1 FROM mp_scheduled_reservations planned
         JOIN mp_host_schedule_blocks block ON block.id=planned.block_id
         JOIN mp_customer_eligibility e ON e.user_id=planned.customer_id
         WHERE planned.id=? AND planned.customer_id=? AND planned.host_id=h.user_id
           AND e.adult=1 AND e.us=1 AND e.policy_version='beta-2026-11'
           AND block.cancelled_at IS NULL AND MAX(planned.protected_from,block.starts_at)<=?
           AND planned.status='SCHEDULED' AND planned.check_in_until>? AND c.expires_at>=planned.protected_until)
         AND NOT EXISTS(SELECT 1 FROM mp_host_claims claim JOIN mp_bookings current ON current.id=claim.booking_id
          WHERE current.status IN ('REQUESTED','ACCEPTED','READY','LIVE') AND claim.expires_at>?
           AND (claim.host_id IN (h.user_id,?) OR claim.customer_id IN (h.user_id,?)))`
      : "";
    const scheduledArgs = scheduled ? [scheduled.id, actor.id, now, now, now, actor.id, actor.id] : [];
    try {
      await db.batch([
        sql(
          `INSERT INTO mp_bookings(id,customer_id,host_id,request_key,fingerprint,experience,duration,format,language,quote,amount_cents,currency,status,expires_at,created_at,updated_at)
          SELECT ?,?,?,?,?,?,?,?,?,?,?,?,'REQUESTED',?,?,?` +
            eligibleSql + scheduledAvailability + scheduledGuard +
            " AND h.user_id=? ON CONFLICT(customer_id,request_key) DO NOTHING",
          bookingId,
          actor.id,
          hostId,
          key,
          digest,
          choice.experience,
          choice.duration,
          choice.format,
          choice.language,
          JSON.stringify(quote),
          quote.totalCents,
          quote.currency,
          expiresAt,
          now,
          now,
          ...eligibleArgs(actor, choice),
          ...availableArgs(now),
          ...scheduledArgs,
          hostId,
        ),
        sql(
          "INSERT INTO mp_host_claims SELECT host_id,customer_id,id,expires_at FROM mp_bookings WHERE id=?",
          bookingId,
        ),
        sql(
          "INSERT INTO mp_booking_events SELECT ?,id,customer_id,'requested',status,? FROM mp_bookings WHERE id=?",
          id(),
          now,
          bookingId,
        ),
        sql(
          "INSERT INTO mp_notifications(id,user_id,booking_id,kind,available_at,created_at) SELECT ?,host_id,id,'host_request',?,? FROM mp_bookings WHERE id=?",
          id(),
          now,
          now,
          bookingId,
        ),
        ...(scheduled ? [
          sql(
            `UPDATE mp_scheduled_reservations SET status='CHECKED_IN',booking_id=?,updated_at=?
             WHERE id=? AND EXISTS(SELECT 1 FROM mp_bookings WHERE id=?)`,
            bookingId, now, scheduled.id, bookingId,
          ),
        ] : []),
      ]);
    } catch (error) {
      if (/UNIQUE constraint failed/i.test(error.message))
        throw new MarketplaceError(
          "HOST_RESERVED",
          "That host or customer already has an active reservation.",
        );
      throw error;
    }
    const stored = await first(
      "SELECT * FROM mp_bookings WHERE customer_id=? AND request_key=?",
      actor.id,
      key,
    );
    requireCondition(
      stored,
      "HOST_RESERVED",
      "Host availability changed. Please search again.",
    );
    requireCondition(
      matchesChoice(stored),
      "KEY_REUSED",
      "This request key belongs to different choices.",
    );
    return { booking: { ...stored, quote: JSON.parse(stored.quote) } };
  }
  async function reserveScheduled(actor, reservation) {
    await authorize(actor, ["customer"]);
    await expire();
    return reserve(actor, {
      hostId: reservation.host_id,
      experience: reservation.experience,
      style: reservation.style,
      duration: reservation.duration,
      format: reservation.format,
      language: reservation.language,
    }, scheduledKeyPrefix + reservation.id, reservation);
  }
  async function transition(actor, payload, action) {
    const b = await booking(actor, payload.bookingId);
    const hostAction = ["accept", "decline"].includes(action);
    requireCondition(
      !hostAction || b.host_id === actor.id,
      "FORBIDDEN",
      "Only the requested host can respond.",
      403,
    );
    if (hostAction) await authorize(actor, ["host"]);
    const allowed =
      action === "cancel" ? ["REQUESTED", "ACCEPTED", "READY"] : ["REQUESTED"];
    requireCondition(
      allowed.includes(b.status),
      "INVALID_STATE",
      "This session cannot make that transition.",
    );
    const status = {
      accept: "ACCEPTED",
      decline: "DECLINED",
      cancel: "CANCELLED",
    }[action];
    const now = clock();
    const originalQuote = JSON.parse(b.quote);
    let expiry = action === "accept" ? now + BETA_QUOTE_TTL : now;
    let quote = originalQuote;
    if (action === "accept") {
      const scheduled = await first(
        "SELECT starts_at,ends_at FROM mp_scheduled_reservations WHERE booking_id=? AND status='CHECKED_IN'",
        b.id,
      );
      if (originalQuote.model === WALLET_PRICE_POLICY.model) {
        if (scheduled) expiry = Math.min(scheduled.ends_at, Math.max(now, scheduled.starts_at) + BETA_QUOTE_TTL);
        quote = { ...originalQuote, expiresAt: expiry };
      } else if (scheduled) {
        quote = { ...originalQuote, expiresAt: now + (originalQuote.expiresAt - b.created_at) };
      } else {
        quote = quoteFor({
          experience: b.experience,
          duration: b.duration,
          format: b.format,
          language: b.language,
          style: originalQuote.style,
          now,
        });
      }
    }
    const transitionId = id();
    const guard = "EXISTS(SELECT 1 FROM mp_booking_events WHERE id=?)";
    const hostCheck =
      action === "accept"
        ? " AND EXISTS(SELECT h.user_id" +
          eligibleSql.replace(unclaimed, "") +
          " AND h.user_id=?)"
        : "";
    const hostArgs =
      action === "accept"
        ? [...eligibleArgs({ id: b.customer_id }, b), b.host_id]
        : [];
    const changes = [
      sql(
        "INSERT INTO mp_booking_events SELECT ?,id,?,?,?,? FROM mp_bookings WHERE id=? AND status=? AND expires_at>?" +
          hostCheck,
        transitionId,
        actor.id,
        action,
        status,
        now,
        b.id,
        b.status,
        now,
        ...hostArgs,
      ),
      sql(
        "UPDATE mp_bookings SET status=?,expires_at=?,quote=?,amount_cents=?,updated_at=? WHERE id=? AND " +
          guard,
        status,
        expiry,
        JSON.stringify(quote),
        quote.totalCents,
        now,
        b.id,
        transitionId,
      ),
    ];
    if (action === "accept")
      changes.push(
        sql(
          "UPDATE mp_host_claims SET expires_at=? WHERE booking_id=? AND " +
            guard,
          expiry,
          b.id,
          transitionId,
        ),
      );
    else {
      changes.push(
        sql(
          "DELETE FROM mp_host_claims WHERE booking_id=? AND " + guard,
          b.id,
          transitionId,
        ),
      );
      changes.push(
        sql(
          `INSERT OR IGNORE INTO mp_refunds(id,booking_id,payment_id,reason,status,created_at,updated_at)
        SELECT ?,booking_id,id,'Cancelled after payment. Review required.','OPEN',?,? FROM mp_payments WHERE booking_id=? AND status='CAPTURED' AND ` +
            guard,
          id(),
          now,
          now,
          b.id,
          transitionId,
        ),
      );
    }
    const recipient =
      action === "cancel" && actor.id === b.customer_id
        ? b.host_id
        : b.customer_id;
    changes.push(
      sql(
        "INSERT INTO mp_notifications(id,user_id,booking_id,kind,available_at,created_at) SELECT ?,?,?,?,?,? WHERE " +
          guard,
        id(),
        recipient,
        b.id,
        action,
        now,
        now,
        transitionId,
      ),
    );
    const result = await db.batch(changes);
    requireCondition(
      result[0].meta.changes === 1,
      "CONCURRENT_UPDATE",
      "This session changed. Refresh before retrying.",
    );
    return { booking: await booking(actor, b.id) };
  }
  function profileFields(payload) {
    const languages = normalizeHostLanguages(payload.languages),
      formats = payload.formats,
      styles = payload.styles || [];
    requireValue(
      languages?.length,
      "Choose at least one language and use valid language codes and proficiency levels.",
    );
    requireValue(
      Array.isArray(formats) &&
        formats.length &&
        formats.length <= 2 &&
        formats.every((format) => ["audio", "video"].includes(format)),
      "Choose supported formats.",
    );
    requireValue(
      Array.isArray(styles) &&
        styles.length <= 9 &&
        styles.every((style) =>
          experiences.some((experience) =>
            stylesFor(experience).some((entry) => entry.id === style),
          ),
        ),
      "Choose supported styles.",
    );
    return [
      text(payload.displayName, 100),
      text(payload.biography, 1000),
      JSON.stringify(languages),
      JSON.stringify([...new Set(formats)]),
      JSON.stringify([...new Set(styles)]),
    ];
  }
  function writeHostInterests(actor, payload) {
    return sql(
      `INSERT INTO mp_host_interests(host_id,interests)
       SELECT ?,? WHERE changes()=1
       ON CONFLICT(host_id) DO UPDATE SET interests=excluded.interests`,
      actor.id,
      JSON.stringify(normalizeHostInterests(payload.interests)),
    );
  }
  async function submitHost(actor, payload) {
    requireValue(
      payload.adult === true &&
        payload.policyVersion === "beta-2026-11" &&
        payload.trainingVersion === "beta-2026-11",
      "Adult eligibility, policies and training acknowledgements are required.",
    );
    const now = clock();
    // D1 includes policy and analytics trigger writes in the profile's
    // meta.changes. Only the final audit insert has a one-row success contract.
    const [, , submissionEvent] = await db.batch([
      sql(
        `INSERT INTO mp_host_profiles(user_id,display_name,biography,languages,formats,styles,status,policy_version,training_version,created_at,updated_at)
        SELECT ?,?,?,?,?,?,'SUBMITTED',?,?,?,? FROM mp_users WHERE id=? AND status='ACTIVE'
        ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name,
        biography=excluded.biography,languages=excluded.languages,formats=excluded.formats,styles=excluded.styles,
        status='SUBMITTED',policy_version=excluded.policy_version,training_version=excluded.training_version,updated_at=excluded.updated_at
        WHERE mp_host_profiles.status IN ('DRAFT','REJECTED')`,
        actor.id,
        ...profileFields(payload),
        payload.policyVersion,
        payload.trainingVersion,
        now,
        now,
        actor.id,
      ),
      writeHostInterests(actor, payload),
      sql(
        "INSERT INTO mp_audit_events SELECT ?,?,?,'host-submitted','{}',? WHERE changes()=1",
        id(),
        actor.id,
        actor.id,
        now,
      ),
    ]);
    requireCondition(
      submissionEvent.meta.changes === 1,
      "INVALID_STATE",
      "This application is already under review or approved, or the account is unavailable.",
    );
    return { status: "SUBMITTED" };
  }
  async function editHostProfile(actor, payload) {
    await authorize(actor, ["host"]);
    requireValue(Number.isSafeInteger(payload.version) && payload.version < Number.MAX_SAFE_INTEGER, "Reload your host profile before editing.");
    const version = Math.max(payload.version + 1, clock());
    const [updated] = await db.batch([
      sql(
        `UPDATE mp_host_profiles SET display_name=?,biography=?,languages=?,formats=?,styles=?,
         updated_at=? WHERE user_id=? AND status='APPROVED'
         AND updated_at=? AND EXISTS(SELECT 1 FROM mp_users WHERE id=? AND status='ACTIVE')
         AND EXISTS(SELECT 1 FROM mp_user_roles WHERE user_id=? AND role='host')`,
        ...profileFields(payload),
        version,
        actor.id,
        payload.version,
        actor.id,
        actor.id,
      ),
      writeHostInterests(actor, payload),
    ]);
    requireCondition(updated.meta.changes === 1, "PROFILE_CHANGED", "Your approved profile changed. Reload it and try again.");
    return { saved: true, version };
  }
  async function reviewHost(actor, payload) {
    await authorize(actor, ["host_reviewer", "admin"], true);
    requireValue(
      [
        "IDENTITY_PENDING",
        "REVIEW_PENDING",
        "APPROVED",
        "REJECTED",
        "SUSPENDED",
      ].includes(payload.status),
      "Choose a review status.",
    );
    const hostId = uuid(payload.hostId);
    const reason = text(payload.reason);
    const current = await first(
      "SELECT * FROM mp_host_profiles WHERE user_id=?",
      hostId,
    );
    requireCondition(current, "NOT_FOUND", "Application not found.", 404);
    requireCondition(actor.id !== hostId, "FORBIDDEN", "A different reviewer must decide this application.", 403);
    if (privateBeta && payload.status === "APPROVED") {
      requireValue(payload.betaConfirmed === true && Number.isSafeInteger(payload.version),
        "Confirm the independent beta review for this version of the application.");
      const reviewId = id(), now = clock();
      const recorded = "EXISTS(SELECT 1 FROM mp_beta_host_checks WHERE review_id=?)";
      const [check] = await db.batch([
        sql(`INSERT INTO mp_beta_host_checks(host_id,invite_id,reviewer_id,review_id,reviewed_at)
          SELECT h.user_id,b.id,?,?,? FROM mp_host_profiles h JOIN mp_users u ON u.id=h.user_id
          JOIN mp_beta_access b ON b.user_id=h.user_id
          WHERE h.user_id=? AND u.status='ACTIVE' AND h.updated_at=?
          AND h.status IN ('SUBMITTED','IDENTITY_PENDING','REVIEW_PENDING')
          AND h.policy_version='beta-2026-11' AND h.training_version='beta-2026-11'
          AND b.revoked_at IS NULL AND b.accepted_at IS NOT NULL AND b.policy_version=?
          ON CONFLICT(host_id) DO UPDATE SET invite_id=excluded.invite_id,reviewer_id=excluded.reviewer_id,
          review_id=excluded.review_id,reviewed_at=excluded.reviewed_at`,
          actor.id,reviewId,now,hostId,payload.version,betaVersion),
        sql(`UPDATE mp_host_profiles SET status='APPROVED',review_reason=?,updated_at=MAX(updated_at+1,?)
          WHERE user_id=? AND ${recorded}`,reason,now,hostId,reviewId),
        sql(`INSERT OR IGNORE INTO mp_user_roles SELECT ?,'host' WHERE ${recorded}`,hostId,reviewId),
        sql(`INSERT INTO mp_audit_events SELECT ?,?,?,'host-reviewed',?,? WHERE ${recorded}`,
          reviewId,actor.id,hostId,JSON.stringify({ status:"APPROVED", scope:"unpaid-beta", reason }),now,reviewId),
      ]);
      requireCondition(check.meta.changes === 1,"ACCESS_CHANGED","Reload the pending application and check membership.",409);
      return { status:"APPROVED", scope:"unpaid-beta" };
    }
    const verification = await first(
      "SELECT * FROM mp_host_verifications WHERE user_id=?",
      hostId,
    );
    requireCondition(
      payload.status !== "APPROVED" ||
        (verification?.status === "VERIFIED" &&
          verification.adult_verified === 1 &&
          verification.jurisdiction === "US" &&
          verification.payout_status === "ELIGIBLE"),
      "VERIFICATION_REQUIRED",
      "Provider verification and payout eligibility are required before approval.",
    );
    const statements = [
      sql(
        "UPDATE mp_host_profiles SET status=?,review_reason=?,updated_at=MAX(updated_at+1,?) WHERE user_id=?",
        payload.status,
        reason,
        clock(),
        hostId,
      ),
      event(actor, hostId, "host-reviewed", { status: payload.status, reason }),
    ];
    if (payload.status === "APPROVED")
      statements.push(
        sql("INSERT OR IGNORE INTO mp_user_roles VALUES(?,'host')", hostId),
      );
    if (payload.status === "SUSPENDED")
      statements.push(
        sql("UPDATE mp_host_presence SET available=0 WHERE host_id=?", hostId),
      );
    await db.batch(statements);
    return { status: payload.status };
  }
  async function certify(actor, payload) {
    await authorize(actor, ["host_reviewer", "admin"], true);
    const hostId = uuid(payload.hostId);
    requireCondition(hostId !== actor.id, "FORBIDDEN", "A different reviewer must certify this host.", 403);
    requireValue(
      experiences.includes(payload.experience) &&
        ["APPROVED", "REVOKED"].includes(payload.status),
      "Choose an experience and certification status.",
    );
    requireValue(
      Number.isSafeInteger(payload.expiresAt) &&
        payload.expiresAt > clock() &&
        payload.expiresAt <= clock() + 366 * 86400000,
      "Choose a certification expiry within one year.",
    );
    const host = await first(
      "SELECT * FROM mp_host_profiles WHERE user_id=?",
      hostId,
    );
    requireCondition(
      host?.status === "APPROVED",
      "INVALID_STATE",
      "Approve the host profile before certifying an experience.",
    );
    await db.batch([
      sql(
        `INSERT INTO mp_certifications VALUES(?,?,?,?,?,1,?,?) ON CONFLICT(host_id,experience) DO UPDATE SET status=excluded.status,
        rubric=excluded.rubric,reviewer_id=excluded.reviewer_id,version=mp_certifications.version+1,
        reviewed_at=excluded.reviewed_at,expires_at=excluded.expires_at`,
        hostId,
        payload.experience,
        payload.status,
        text(payload.rubric),
        actor.id,
        clock(),
        payload.expiresAt,
      ),
      event(actor, hostId, "certification-reviewed", {
        experience: payload.experience,
        status: payload.status,
      }),
    ]);
    return { status: payload.status };
  }
  async function activity(actor, payload) {
    const b = await booking(actor, payload.bookingId);
    const walletCall = JSON.parse(b.quote).model === WALLET_PRICE_POLICY.model;
    const walletActive = "EXISTS(SELECT 1 FROM mp_wallet_calls WHERE booking_id=? AND status='RUNNING' AND MIN(customer_until,host_until,ends_at)>?)";
    requireCondition(
      b.status === "LIVE" && (!walletCall || await first("SELECT 1 WHERE " + walletActive, b.id, clock())),
      "INVALID_STATE",
      "Activities require an active session.",
    );
    requireValue(
      Number.isSafeInteger(payload.revision) && payload.revision >= 0,
      "A current activity revision is required.",
    );
    if (["pace","pick"].includes(payload.operation)) {
      requireCondition(walletSimulation && walletCall, "INVALID_STATE", "Shared choices require a simulated session.");
      return recordTurn(db,b,actor,payload,clock(),privateBeta);
    }
    requireValue(
      ["select", "advance", "reveal", "complete", "clear"].includes(
        payload.operation,
      ),
      "Choose an activity operation.",
    );
    const selected = payload.activityId
      ? activities.find(
          (entry) =>
            entry.id === payload.activityId &&
            entry.experience === b.experience,
        )
      : null;
    requireValue(
      payload.operation !== "select" || selected,
      "Choose a compatible activity.",
    );
    await sql(
      "INSERT OR IGNORE INTO mp_activity_sessions(booking_id,updated_at) VALUES(?,?)",
      b.id,
      clock(),
    ).run();
    const current = await first(
      "SELECT * FROM mp_activity_sessions WHERE booking_id=?",
      b.id,
    );
    requireCondition(
      current.revision === payload.revision,
      "STALE_REVISION",
      "The activity changed. Refresh before trying again.",
    );
    requireCondition(
      payload.operation !== "reveal" ||
        activities.find((entry) => entry.id === current.activity_id)?.answer,
      "INVALID_STATE",
      "This activity has no answer to reveal.",
    );
    requireCondition(
      ["select", "clear"].includes(payload.operation) || current.activity_id,
      "INVALID_STATE",
      "Choose an activity first.",
    );
    if (!["select","clear"].includes(payload.operation)) {
      const item = activities.find(entry => entry.id === current.activity_id);
      requireCondition(item && !current.completed && (payload.operation !== "advance" ||
        current.prompt_index+1 < activityRounds(item).length), "INVALID_STATE", "Choose another activity or return to conversation.");
    }
    const next = {
      id:
        payload.operation === "select"
          ? selected.id
          : payload.operation === "clear"
            ? null
            : current.activity_id,
      prompt:
        payload.operation === "advance"
          ? current.prompt_index + 1
          : payload.operation === "select" || payload.operation === "clear"
            ? 0
            : current.prompt_index,
      reveal:
        payload.operation === "reveal"
          ? 1
          : payload.operation === "advance" ||
              payload.operation === "select" ||
              payload.operation === "clear"
            ? 0
            : current.answer_revealed,
      completed:
        payload.operation === "complete"
          ? 1
          : payload.operation === "select" || payload.operation === "clear"
            ? 0
            : current.completed,
    };
    const result = await db.batch([
      sql(
        "UPDATE mp_activity_sessions SET activity_id=?,revision=revision+1,prompt_index=?,answer_revealed=?,completed=?,updated_by=?,updated_at=? WHERE booking_id=? AND revision=?" +
          " AND EXISTS(SELECT 1 FROM mp_bookings b WHERE b.id=mp_activity_sessions.booking_id AND b.status='LIVE')" +
          (walletCall ? " AND " + walletActive : ""),
        next.id,
        next.prompt,
        next.reveal,
        next.completed,
        actor.id,
        clock(),
        b.id,
        payload.revision,
        ...(walletCall ? [b.id, clock()] : []),
      ),
      sql(
        `INSERT INTO mp_activity_events SELECT ?,booking_id,revision,?,?,activity_id,? FROM mp_activity_sessions
        WHERE changes()=1 AND booking_id=? AND revision=? AND updated_by=?`,
        id(),
        actor.id,
        payload.operation,
        clock(),
        b.id,
        payload.revision + 1,
        actor.id,
      ),
    ]);
    requireCondition(
      result[0].meta.changes === 1,
      "STALE_REVISION",
      "The activity changed. Refresh before trying again.",
    );
    return {
      activity: await first(
        "SELECT * FROM mp_activity_sessions WHERE booking_id=?",
        b.id,
      ),
    };
  }
  async function report(actor, payload, key) {
    const b = await booking(actor, payload.bookingId);
    const reportedId = b.customer_id === actor.id ? b.host_id : b.customer_id;
    requireValue(
      ["conduct", "harassment", "scam", "boundaries", "other"].includes(
        payload.category,
      ),
      "Choose a report category.",
    );
    const narrative = text(payload.reason);
    const digest = fingerprint(
      JSON.stringify({
        bookingId: b.id,
        category: payload.category,
        urgent: payload.urgent === true,
        narrative,
      }),
    );
    const previous = await first(
      "SELECT id,fingerprint FROM mp_safety_reports WHERE reporter_id=? AND request_key=?",
      actor.id,
      key,
    );
    if (previous) {
      requireCondition(
        previous.fingerprint === digest,
        "KEY_REUSED",
        "This request key belongs to a different report.",
      );
      return { caseId: previous.id, replayed: true };
    }
    const reportId = id();
    const urgent = payload.urgent === true;
    const guard = "EXISTS(SELECT 1 FROM mp_safety_reports WHERE id=?)";
    const statements = [
      sql(
        "INSERT INTO mp_safety_reports(id,reporter_id,reported_id,booking_id,category,severity,narrative,status,created_at,updated_at,request_key,fingerprint) VALUES(?,?,?,?,?,?,?,'OPEN',?,?,?,?) ON CONFLICT(reporter_id,request_key) DO NOTHING",
        reportId,
        actor.id,
        reportedId,
        b.id,
        payload.category,
        urgent ? "URGENT" : "STANDARD",
        narrative,
        clock(),
        clock(),
        key,
        digest,
      ),
      sql(
        "INSERT INTO mp_audit_events SELECT ?,?,?,?,'{}',? WHERE " + guard,
        id(),
        actor.id,
        reportId,
        "report-submitted",
        clock(),
        reportId,
      ),
    ];
    if (urgent && activeStates.includes(b.status))
      statements.push(
        sql(
          "UPDATE mp_bookings SET status='SAFETY_ENDED',updated_at=? WHERE id=? AND status IN ('REQUESTED','ACCEPTED','READY','LIVE') AND " +
            guard,
          clock(),
          b.id,
          reportId,
        ),
        sql(
          "DELETE FROM mp_host_claims WHERE booking_id=? AND " + guard,
          b.id,
          reportId,
        ),
        sql(
          `INSERT OR IGNORE INTO mp_refunds(id,booking_id,payment_id,reason,status,created_at,updated_at)
        SELECT ?,booking_id,id,'Safety termination. Review required.','OPEN',?,? FROM mp_payments WHERE booking_id=? AND status='CAPTURED' AND ` +
            guard,
          id(),
          clock(),
          clock(),
          b.id,
          reportId,
        ),
        sql(
          "INSERT INTO mp_booking_events SELECT ?,id,?,'safety-ended','SAFETY_ENDED',? FROM mp_bookings WHERE id=? AND " +
            guard,
          id(),
          actor.id,
          clock(),
          b.id,
          reportId,
        ),
      );
    await db.batch(statements);
    const stored = await first(
      "SELECT id,fingerprint FROM mp_safety_reports WHERE reporter_id=? AND request_key=?",
      actor.id,
      key,
    );
    requireCondition(
      stored.fingerprint === digest,
      "KEY_REUSED",
      "This request key belongs to a different report.",
    );
    return { caseId: stored.id };
  }
  async function act(actor, action, payload = {}, requestKey) {
    await authorize(actor);
    requireValue(
      payload && typeof payload === "object" && !Array.isArray(payload),
      "A request object is required.",
    );
    if (action === "reserve") await expire();
    else if (typeof payload.bookingId === "string" && payload.bookingId)
      await expire({ actorId: actor.id, bookingId: uuid(payload.bookingId) });
    const window = Math.floor(clock() / 60000);
    const limit = await sql(
      "INSERT INTO mp_rate_limits VALUES(?,?,1) ON CONFLICT(user_id,window) DO UPDATE SET count=count+1 RETURNING count",
      actor.id,
      window,
    ).first();
    requireCondition(
      limit.count <= 120,
      "RATE_LIMITED",
      "Too many requests. Try again shortly.",
      429,
    );
    switch (action) {
      case "reserve":
        return reserve(actor, payload, text(requestKey, 128));
      case "accept":
      case "decline":
      case "cancel":
        return transition(actor, payload, action);
      case "host-submit":
        return submitHost(actor, payload);
      case "host-profile-edit":
        return editHostProfile(actor, payload);
      case "host-languages": {
        await authorize(actor, ["host"]);
        const languages = normalizeHostLanguages(payload.languages);
        requireValue(
          languages?.length,
          "Choose at least one valid conversation language.",
        );
        const changed = await first(
          `UPDATE mp_host_profiles SET languages=?,updated_at=MAX(updated_at+1,?)
           WHERE user_id=? AND status='APPROVED'
             AND EXISTS(SELECT 1 FROM mp_users WHERE id=? AND status='ACTIVE')
             AND EXISTS(SELECT 1 FROM mp_user_roles WHERE user_id=? AND role='host')
           RETURNING user_id`,
          JSON.stringify(languages),
          clock(),
          actor.id,
          actor.id,
          actor.id,
        );
        requireCondition(changed, "FORBIDDEN", "Host approval is required.", 403);
        return { languages };
      }
      case "host-review":
        return reviewHost(actor, payload);
      case "certify":
        return certify(actor, payload);
      case "heartbeat": {
        await authorize(actor, ["host"]);
        const host = await first(
          "SELECT status FROM mp_host_profiles WHERE user_id=?",
          actor.id,
        );
        requireCondition(
          host?.status === "APPROVED",
          "FORBIDDEN",
          "Host approval is required.",
          403,
        );
        requireValue(
          typeof payload.available === "boolean",
          "Choose an availability state.",
        );
        const now = clock();
        if (payload.renew === true) {
          requireValue(payload.available, "Renew an active availability lease.");
          const renewed = await first(
            "UPDATE mp_host_presence SET last_seen_at=? WHERE host_id=? AND available=1 AND last_seen_at BETWEEN ? AND ? AND EXISTS(SELECT 1 FROM mp_host_profiles h JOIN mp_users u ON u.id=h.user_id WHERE h.user_id=host_id AND h.status='APPROVED' AND u.status='ACTIVE') RETURNING last_seen_at",
            now,
            actor.id,
            now - presenceLifetime,
            now,
          );
          return {
            available: Boolean(renewed),
            lastSeenAt: renewed?.last_seen_at ?? null,
          };
        }
        const changed = await first(
          "INSERT INTO mp_host_presence SELECT h.user_id,?,? FROM mp_host_profiles h JOIN mp_users u ON u.id=h.user_id WHERE h.user_id=? AND h.status='APPROVED' AND u.status='ACTIVE' ON CONFLICT(host_id) DO UPDATE SET available=excluded.available,last_seen_at=excluded.last_seen_at RETURNING last_seen_at",
          Number(payload.available),
          now,
          actor.id,
        );
        requireCondition(changed, "FORBIDDEN", "Host approval is required.", 403);
        return { available: payload.available, lastSeenAt: changed.last_seen_at };
      }
      case "favourite": {
        const hostId = uuid(payload.hostId);
        requireValue(
          typeof payload.saved === "boolean" && hostId !== actor.id,
          "Choose a valid host and saved state.",
        );
        const host = await first(
          "SELECT user_id FROM mp_host_profiles WHERE user_id=? AND status='APPROVED'",
          hostId,
        );
        requireCondition(host, "NOT_FOUND", "Host not found.", 404);
        const blocked = await first(
          "SELECT 1 FROM mp_blocks WHERE (owner_id=? AND blocked_id=?) OR (owner_id=? AND blocked_id=?)",
          actor.id,
          hostId,
          hostId,
          actor.id,
        );
        requireCondition(!blocked, "BLOCKED", "This host is blocked.");
        await (
          payload.saved
            ? sql(
                "INSERT OR IGNORE INTO mp_favourites VALUES(?,?,?)",
                actor.id,
                hostId,
                clock(),
              )
            : sql(
                "DELETE FROM mp_favourites WHERE customer_id=? AND host_id=?",
                actor.id,
                hostId,
              )
        ).run();
        return { saved: payload.saved };
      }
      case "block": {
        const blockedId = uuid(payload.userId);
        requireValue(blockedId !== actor.id, "Choose a different account.");
        // A relationship is required so arbitrary public IDs cannot be probed through block requests.
        const related = await first(
          "SELECT id FROM mp_bookings WHERE (customer_id=? AND host_id=?) OR (host_id=? AND customer_id=?)",
          actor.id,
          blockedId,
          actor.id,
          blockedId,
        );
        requireCondition(
          related,
          "NOT_FOUND",
          "Related account not found.",
          404,
        );
        await db.batch([
          sql(
            "INSERT OR IGNORE INTO mp_blocks VALUES(?,?,?)",
            actor.id,
            blockedId,
            clock(),
          ),
          sql(
            "DELETE FROM mp_favourites WHERE customer_id=? AND host_id=?",
            actor.id,
            blockedId,
          ),
          event(actor, blockedId, "blocked"),
        ]);
        return { blocked: true };
      }
      case "report":
        return report(actor, payload, text(requestKey, 128));
      case "case-decision": {
        await authorize(actor, ["safety", "admin"], true);
        requireValue(
          ["ASSIGNED", "ESCALATED", "CLOSED"].includes(payload.status),
          "Choose a case decision.",
        );
        const caseId = uuid(payload.caseId);
        const current = await first(
          "SELECT * FROM mp_safety_reports WHERE id=?",
          caseId,
        );
        requireCondition(
          current && current.status !== "CLOSED",
          "INVALID_STATE",
          "This case is unavailable.",
        );
        requireCondition(
          current.status !== payload.status,
          "INVALID_STATE",
          "Choose a different case status.",
        );
        const reason = text(payload.reason);
        const decisionId = id();
        const result = await db.batch([
          sql(
            "INSERT INTO mp_case_events SELECT ?,id,?,?,?,? FROM mp_safety_reports WHERE id=? AND status=?",
            decisionId,
            actor.id,
            payload.status,
            reason,
            clock(),
            caseId,
            current.status,
          ),
          sql(
            "UPDATE mp_safety_reports SET status=?,assigned_to=?,updated_at=? WHERE id=? AND EXISTS(SELECT 1 FROM mp_case_events WHERE id=?)",
            payload.status,
            actor.id,
            clock(),
            caseId,
            decisionId,
          ),
        ]);
        requireCondition(
          result[0].meta.changes === 1,
          "CONCURRENT_UPDATE",
          "This case changed. Refresh before retrying.",
        );
        return { status: payload.status };
      }
      case "activity":
        return activity(actor, payload);
      case "review":
        return reviews.submit(actor, payload, requestKey);
      case "review-publication":
        return reviews.moderate(actor, payload);
      case "refund-request": {
        const b = await booking(actor, payload.bookingId);
        requireCondition(
          b.customer_id === actor.id && !activeStates.includes(b.status),
          "INVALID_STATE",
          "End the session before requesting a refund review.",
        );
        const reason = text(payload.reason),
          key = text(requestKey, 128),
          digest = fingerprint(JSON.stringify({ bookingId: b.id, reason }));
        const replay = await first(
          "SELECT booking_id,fingerprint FROM mp_refund_request_keys WHERE user_id=? AND request_key=?",
          actor.id,
          key,
        );
        if (replay) {
          requireCondition(
            replay.booking_id === b.id && replay.fingerprint === digest,
            "KEY_REUSED",
            "This request key belongs to another refund request.",
          );
          return { requested: true, replayed: true };
        }
        const payment = await first(
          "SELECT id FROM mp_payments WHERE booking_id=? AND status='CAPTURED'",
          b.id,
        );
        requireCondition(
          payment,
          "INVALID_STATE",
          "There is no captured payment to review.",
        );
        const marker = id(),
          now = clock(),
          guard = "EXISTS(SELECT 1 FROM mp_refund_request_keys WHERE id=?)";
        await db.batch([
          sql(
            "INSERT OR IGNORE INTO mp_refund_request_keys VALUES(?,?,?,?,?,?)",
            marker,
            actor.id,
            key,
            b.id,
            digest,
            now,
          ),
          sql(
            "INSERT OR IGNORE INTO mp_refunds(id,booking_id,payment_id,reason,status,created_at,updated_at) SELECT ?,?,?,?,'OPEN',?,? WHERE " +
              guard,
            id(),
            b.id,
            payment.id,
            reason,
            now,
            now,
            marker,
          ),
          sql(
            "UPDATE mp_refunds SET status='OPEN',reason=?,reviewer_id=NULL,resolution=NULL,updated_at=? WHERE booking_id=? AND status IN ('REFUNDED','REJECTED') AND NOT EXISTS(SELECT 1 FROM mp_refund_awards a WHERE a.refund_id=mp_refunds.id AND a.status IN ('APPROVED','SUBMITTED')) AND EXISTS(SELECT 1 FROM mp_payments p LEFT JOIN mp_payment_refund_totals t ON t.payment_id=p.id WHERE p.id=mp_refunds.payment_id AND p.amount_cents>COALESCE(t.refunded_cents,0)) AND " +
              guard,
            reason,
            now,
            b.id,
            marker,
          ),
          sql(
            "INSERT INTO mp_audit_events SELECT ?,?,?,'refund-review-requested','{}',? WHERE " +
              guard,
            id(),
            actor.id,
            b.id,
            now,
            marker,
          ),
        ]);
        const stored = await first(
          "SELECT fingerprint FROM mp_refund_request_keys WHERE user_id=? AND request_key=?",
          actor.id,
          key,
        );
        requireCondition(
          stored?.fingerprint === digest,
          "KEY_REUSED",
          "This request key belongs to another refund request.",
        );
        return { requested: true };
      }
      case "refund-decision": {
        const { createPaymentService } = await import("./finance.mjs");
        return createPaymentService(db, { clock }).reviewRefund(
          actor,
          payload,
          text(requestKey, 128),
        );
      }
      default:
        throw new MarketplaceError(
          "NOT_FOUND",
          "This staging operation is unavailable.",
          404,
        );
    }
  }
  async function read(actor, resource, recordId, filter = {}) {
    const roles = await authorize(actor);
    if (resource === "bookings") await expire({ actorId: actor.id });
    if (recordId && ["booking", "activity"].includes(resource))
      await expire({ actorId: actor.id, bookingId: uuid(recordId) });
    switch (resource) {
      case "me": {
        const now = clock();
        const hostPresence = roles.includes("host")
          ? await first(
              "SELECT p.available, p.last_seen_at FROM mp_host_profiles h LEFT JOIN mp_host_presence p ON h.user_id=p.host_id WHERE h.user_id=? AND h.status='APPROVED'",
              actor.id,
            )
          : null;
        return {
          id: actor.id,
          roles,
          hostAvailable:
            hostPresence?.available === 1 &&
            hostPresence.last_seen_at >= now - presenceLifetime &&
            hostPresence.last_seen_at <= now,
          mode: "staging",
          livePaymentsEnabled: false,
          liveCallsEnabled: false,
        };
      }
      case "bookings":
        return all(
          `SELECT b.id,b.customer_id,b.host_id,b.status,b.experience,b.duration,b.format,b.language,
            b.amount_cents,b.currency,b.created_at,
            json_extract(b.quote,'$.model') AS pricing_model,
            json_extract(b.quote,'$.rateCents') AS rate_cents,
            (b.customer_id=? AND b.status='COMPLETED' AND ${eligibleReviewCharge}) AS review_eligible,
            (b.customer_id=? AND EXISTS(
              SELECT 1 FROM mp_reviews r WHERE r.booking_id=b.id AND r.customer_id=b.customer_id
            )) AS review_saved
           FROM mp_bookings b WHERE b.customer_id=? OR b.host_id=? ORDER BY b.created_at DESC LIMIT 100`,
          actor.id,
          actor.id,
          actor.id,
          actor.id,
        );
      case "my-review":
        return reviews.own(actor, recordId);
      case "review-moderation":
      case "review-published":
        return reviews.moderationQueue(
          actor,
          resource === "review-published",
          filter.page,
        );
      case "booking": {
        const b = await booking(actor, recordId);
        const host = actor.id === b.customer_id
          ? await first("SELECT display_name FROM mp_host_profiles WHERE user_id=?", b.host_id)
          : null;
        return {
          ...b,
          quote: JSON.parse(b.quote),
          host_display_name: host?.display_name ?? null,
        };
      }
      case "hosts": {
        const choice = preferences(filter);
        const hostId = filter.hostId ? uuid(filter.hostId) : null;
        const search = hostSearch(filter.query, choice.experience);
        return all(
          `SELECT h.user_id,h.display_name,h.biography,h.languages,h.formats,h.styles,${hostInterestsSql} AS interests` +
            eligibleSql.replace(
              unclaimed,
              unclaimedNow,
            ) + scheduledAvailability +
            (hostId ? " AND h.user_id=?" : "") +
            search.condition +
            " ORDER BY h.user_id LIMIT 100",
          ...eligibleArgs(actor, choice),
          clock(),
          ...scheduledAvailabilityArgs(clock(), choice.duration, actor.id),
          ...(hostId ? [hostId] : []),
          ...search.parameters,
        );
      }
      case "languages": {
        const { experience, format } = filter;
        const duration = filter.duration === 30 ? 30 : 15;
        const hostId = filter.hostId ? uuid(filter.hostId) : null;
        requireValue(
          (!experience || experiences.includes(experience)) &&
            (!format || ["audio", "video"].includes(format)),
          "Choose a supported experience and session format.",
        );
        const now = clock();
        const rows = await all(
          `SELECT ${normalizedLanguageSql} AS tag,
             MAX(CASE WHEN ${freshPresence} ${unclaimedNow} ${scheduledAvailability} THEN 1 ELSE 0 END) AS available_now
             ${supplyJoins}
             LEFT JOIN mp_host_presence p ON p.host_id=h.user_id
             CROSS JOIN ${hostLanguageRows}
             WHERE ${approvedSupply} AND c.expires_at>?
             AND h.user_id<>?
             AND NOT EXISTS(SELECT 1 FROM mp_blocks WHERE (owner_id=? AND blocked_id=h.user_id) OR (owner_id=h.user_id AND blocked_id=?))` +
            (experience ? " AND c.experience=?" : "") +
            (format ? " AND EXISTS(SELECT 1 FROM json_each(h.formats) WHERE value=?)" : "") +
            (hostId ? " AND h.user_id=?" : "") +
            " GROUP BY tag",
          now - presenceLifetime,
          now,
          now,
          ...scheduledAvailabilityArgs(now, duration, actor.id),
          now,
          actor.id,
          actor.id,
          actor.id,
          ...(experience ? [experience] : []),
          ...(format ? [format] : []),
          ...(hostId ? [hostId] : []),
        );
        return rows
          .flatMap((row) => {
            const tag = normalizeLanguageTag(row.tag);
            return tag
              ? [{ tag, label: languageName(tag), availableNow: row.available_now === 1 }]
              : [];
          })
          .sort((a, b) => a.label.localeCompare(b.label));
      }
      case "application":
        return first(
          `SELECT h.*,${hostInterestsSql} AS interests FROM mp_host_profiles h WHERE user_id=?`,
          actor.id,
        );
      case "applications": {
        await authorize(actor, ["host_reviewer", "admin"], true);
        const page = filter.page ?? 0;
        requireValue(
          Number.isSafeInteger(page) && page >= 0 && page <= 10000,
          "Choose a valid application queue page.",
        );
        return all(
          `SELECT h.*,${privateBeta ? 1 : 0} AS beta_only,${hostInterestsSql} AS interests FROM mp_host_profiles h
           ORDER BY CASE WHEN h.status IN ('SUBMITTED','IDENTITY_PENDING','REVIEW_PENDING') THEN 0 ELSE 1 END,
             h.created_at,h.user_id LIMIT 100 OFFSET ?`,
          page * 100,
        );
      }
      case "safety":
      case "safety-history": {
        await authorize(actor, ["safety", "admin"], true);
        const page = filter.page ?? 0;
        const offset = page * 100;
        requireValue(
          Number.isSafeInteger(page) &&
            page >= 0 &&
            Number.isSafeInteger(offset),
          "Choose a valid safety queue page.",
        );
        if (resource === "safety-history")
          return all(
            "SELECT * FROM mp_safety_reports WHERE status='CLOSED' ORDER BY updated_at DESC,id DESC LIMIT 100 OFFSET ?",
            offset,
          );
        return all(
          "SELECT * FROM mp_safety_reports WHERE status<>'CLOSED' ORDER BY severity DESC,created_at,id LIMIT 100 OFFSET ?",
          offset,
        );
      }
      case "my-reports":
        return all(
          "SELECT id,category,severity,status,created_at FROM mp_safety_reports WHERE reporter_id=? ORDER BY created_at DESC LIMIT 100",
          actor.id,
        );
      case "refunds": {
        await authorize(actor, ["finance", "admin"], true);
        const page = filter.page ?? 0;
        requireValue(
          Number.isSafeInteger(page) && page >= 0 && page <= 10000,
          "Choose a valid refund queue page.",
        );
        return all(
          `SELECT r.*,p.status AS payment_status,
             p.amount_cents-COALESCE(t.refunded_cents,0) AS remaining_cents,
             tip.status AS tip_status,
             tip.amount_cents-COALESCE(tr.refunded_cents,0) AS tip_remaining_cents
           FROM mp_refunds r
           JOIN mp_payments p ON p.id=r.payment_id
           LEFT JOIN mp_payment_refund_totals t ON t.payment_id=p.id
           LEFT JOIN mp_tips tip ON tip.booking_id=r.booking_id
           LEFT JOIN mp_tip_refund_totals tr ON tr.tip_id=tip.id
           ORDER BY CASE WHEN r.status IN ('OPEN','APPROVED') THEN 0 ELSE 1 END,
             r.created_at,r.id
           LIMIT 100 OFFSET ?`,
          page * 100,
        );
      }
      case "activity": {
        const b = await booking(actor, recordId);
        const state = await first("SELECT * FROM mp_activity_sessions WHERE booking_id=?", recordId);
        return walletSimulation && JSON.parse(b.quote).model === WALLET_PRICE_POLICY.model
          ? readTurn(db,b,actor,state,clock(),privateBeta) : state;
      }
      case "notifications":
        return all(
          "SELECT id,booking_id,kind,status,created_at FROM mp_notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100",
          actor.id,
        );
      case "analytics": {
        await authorize(actor, ["admin"], true);
        const summary = await first(
          "SELECT COUNT(*) requested,SUM(CASE WHEN status='COMPLETED' THEN 1 ELSE 0 END) completed FROM mp_bookings",
        );
        const worth = await first(
          "SELECT COUNT(worth_it) responses,SUM(CASE WHEN worth_it=1 THEN 1 ELSE 0 END) yes FROM mp_reviews",
        );
        return {
          mode: "staging",
          requested: summary.requested,
          completed: summary.completed || 0,
          worthIt: { yes: worth.yes || 0, responses: worth.responses },
        };
      }
      default:
        throw new MarketplaceError("NOT_FOUND", "Resource not found.", 404);
    }
  }
  return { provisionIdentity, authorize, act, read, expire, reserveScheduled, privateBeta };
}
