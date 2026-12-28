import {
  createScheduling,
  schedulingActions,
  schedulingReads,
} from "./scheduling.mjs";
import {
  createOnboarding,
  createStripeVerificationLookup,
} from "./onboarding.mjs";
import { createOperations } from "./operations.mjs";
import { withdrawMedia } from "./media-storage.mjs";
import {
  createGuestInvitations,
  guestInvitationActions,
  guestReportActions,
  requireGuestInvitations,
} from "./guest-invitations.mjs";
import { createSessionService } from "./sessions.mjs";
import { createStripeSandbox, createDailyTestProvider } from "./providers.mjs";
import { createPaymentService } from "./finance.mjs";
import { MarketplaceError, requireCondition as need } from "./errors.mjs";
import { fingerprint } from "../fingerprint.mjs";
import { createExperienceService } from "./experience.mjs";
import { createPrivacy, privacyPolicyFromConfig } from "./privacy.mjs";
import { createPayoutService } from "./payouts.mjs";
import { createOperationsConsole } from "./console.mjs";
import { readOperationalReadiness } from "./readiness.mjs";
import { invitations } from "./beta-access.mjs";
import { bookableExperiences } from "../catalog.mjs";
import { recommendMoment, recommendStyle } from "../style-recommendation.mjs";
import { hostInterestsSql, supplyFor } from "./supply.mjs";
import { walletSimulationEnabled } from "./pricing.mjs";
import { createWallet, walletActions, walletReads, walletFeePolicyFromConfig } from "./wallet.mjs";
import {
  createPricingTiers,
  pricingTierActions,
  pricingTierReads,
  currentHostRatesForHosts,
  simulatedReviewStatisticsForHosts,
} from "./pricing-tiers.mjs";

const onboardingActions = new Set([
  "customer-eligibility",
  "host-verification-review",
  "host-intro-review",
  "host-appeal",
  "appeal-decision",
]);
const onboardingReads = new Set([
  "eligibility",
  "my-intros",
  "my-appeals",
  "intros",
  "appeals",
  "verifications",
]);
export function marketplaceServices({
  db,
  config,
  service,
  clock,
  providers = {},
}) {
  const provider =
    providers.payment ||
    (typeof config.STRIPE_SANDBOX_SECRET_KEY === "string" &&
    config.STRIPE_SANDBOX_SECRET_KEY.startsWith("sk_test_")
      ? createStripeSandbox({ secretKey: config.STRIPE_SANDBOX_SECRET_KEY })
      : undefined);
  const videoProvider =
    providers.video ||
    (config.DAILY_ALLOW_TEST_ROOMS === "true" && config.DAILY_API_KEY
      ? createDailyTestProvider({
          apiKey: config.DAILY_API_KEY,
          allowTestRooms: true,
        })
      : undefined);
  const verificationProvider =
    providers.verification ||
    (typeof config.STRIPE_SANDBOX_SECRET_KEY === "string" &&
    config.STRIPE_SANDBOX_SECRET_KEY.startsWith("sk_test_")
      ? createStripeVerificationLookup({
          secretKey: config.STRIPE_SANDBOX_SECRET_KEY,
        })
      : undefined);
  const sessions = createSessionService(db, { clock, videoProvider });
  const walletSimulation = walletSimulationEnabled(config);
  const wallet = createWallet(db, { clock, authorize: service.authorize, fundingOutcome: providers.walletFunding,
    ...(walletSimulation ? { feePolicy: walletFeePolicyFromConfig(config),
      mediaMicrosPerParticipantMinute: Number(config.MARKETPLACE_WALLET_MEDIA_MICROS_PER_PARTICIPANT_MINUTE || 0),
    } : {}) });
  const scheduling = createScheduling(db, { clock, authorize: service.authorize, service, walletSimulation });
  const pricingTiers = createPricingTiers(db, { clock, authorize: service.authorize,
    ...(walletSimulation && config.MARKETPLACE_WALLET_MINIMUM_REVIEW_MS ? {
      minimumUsageMs: Number(config.MARKETPLACE_WALLET_MINIMUM_REVIEW_MS),
    } : {}),
  });
  return {
    walletSimulation,
    wallet,
    scheduling,
    pricingTiers,
    onboarding: createOnboarding(db, {
      clock,
      bucket: config.MARKETPLACE_MEDIA,
      authorize: service.authorize,
      verificationProvider,
    }),
    operations: createOperations(db, { clock, authorize: service.authorize }),
    sessions,
    payments: createPaymentService(db, { clock, provider }),
    experience: createExperienceService(db, {
      clock,
      authorize: service.authorize,
      service,
      bucket: config.MARKETPLACE_MEDIA,
    }),
    payouts: createPayoutService(db, {
      clock,
      provider,
      authorize: service.authorize,
      allowTestTransfers: config.MARKETPLACE_ALLOW_TEST_TRANSFERS === "true",
    }),
    console: createOperationsConsole(db, {
      clock,
      authorize: service.authorize,
    }),
    privacy: createPrivacy(db, {
      clock,
      authorize: service.authorize,
      bucket: config.MARKETPLACE_MEDIA,
      policy: privacyPolicyFromConfig(config),
      async endSession(actor, bookingId) {
        if (await wallet.endForSafety(bookingId)) return;
        await sessions.endSession(actor, bookingId);
      },
    }),
  };
}
export async function readMarketplace(context, resource, id, filter = {}) {
  if (resource === "beta-invites") return invitations(context,resource,filter);
  if (resource === "release-readiness") return readOperationalReadiness(context);
  const { db, config, service, actor } = context,
    domain = marketplaceServices(context);
  if (walletReads.has(resource) || pricingTierReads.has(resource)) {
    need(domain.walletSimulation, "WALLET_DISABLED", "The simulated wallet is disabled.", 503);
    return walletReads.has(resource)
      ? domain.wallet.read(actor, resource, id)
      : domain.pricingTiers.read(actor, resource, id, filter);
  }
  if (schedulingReads.has(resource))
    return domain.scheduling.read(actor, resource, id, filter);
  if (resource === "guest-invitation") {
    await service.authorize(actor);
    requireGuestInvitations(config);
    return createGuestInvitations(db, { clock: context.clock }).read(actor, id);
  }
  if (resource === "demo-guest-reports") {
    const roles = await service.authorize(actor, ["safety", "admin"], true);
    const reports = await createGuestInvitations(db, { clock: context.clock }).reports(filter.page ?? 0);
    return reports.map(({ assignedTo, ...report }) => ({
      ...report,
      assignedToMe: assignedTo === actor.id,
      canReassign: roles.includes("admin") && assignedTo !== null && assignedTo !== actor.id && report.status !== "RESOLVED",
    }));
  }
  if (resource === "bookings") {
    if (domain.walletSimulation) await domain.wallet.expire({ actorId: actor.id });
    await domain.sessions.expire({ actorId: actor.id });
  }
  if (id && ["booking", "receipt", "activity", "session"].includes(resource)) {
    if (domain.walletSimulation) await domain.wallet.expire({ actorId: actor.id, bookingId: id });
    await domain.sessions.expire({ actorId: actor.id, bookingId: id });
  }
  if (onboardingReads.has(resource))
    return domain.onboarding.read(actor, resource, filter.page);
  if (resource === "me") {
    const profile = await service.read(actor, "me");
    return {
      ...profile,
      staffStepUp: actor.stepUp === true,
      walletSimulation: domain.walletSimulation,
      eligible: (await domain.onboarding.read(actor, "eligibility")).eligible,
    };
  }
  if (resource === "session") return domain.sessions.read(actor, id);
  if (resource === "style-recommendation") {
    const { experience } = filter;
    const anyExperience = experience === "surprise";
    need(
      anyExperience || bookableExperiences.some((item) => item.id === experience),
      "VALIDATION",
      "Choose an experience to get a recommendation.",
      400,
    );
    const { eligible } = await domain.onboarding.read(actor, "eligibility");
    const history = eligible
      ? (
          await db
            .prepare(
              `SELECT b.experience,b.status,
                CASE WHEN json_valid(b.quote) THEN json_extract(b.quote,'$.style') END AS style,
                r.rating,r.worth_it,d.comfort_rating AS comfortRating
              FROM mp_bookings b
              LEFT JOIN mp_reviews r ON r.booking_id=b.id AND r.customer_id=b.customer_id
              LEFT JOIN mp_review_details d ON d.booking_id=r.booking_id
              WHERE b.customer_id=? AND (? OR b.experience=?)
                AND b.status='COMPLETED'
              ORDER BY b.created_at DESC,b.id DESC LIMIT 24`,
            )
            .bind(actor.id, Number(anyExperience), experience)
            .all()
        ).results.map(({ worth_it, ...row }) => ({
          ...row,
          worthIt: worth_it === null ? null : worth_it === 1,
        }))
      : [];
    return anyExperience
      ? recommendMoment(history)
      : { experience, ...recommendStyle(experience, history) };
  }
  if (resource === "hosts" || resource === "scheduled-host-profile") {
    const scheduled = resource === "scheduled-host-profile";
    let hosts;
    if (scheduled) {
      const { supplyJoins, approvedSupply } = supplyFor(service.privateBeta);
      const message = "This host has no scheduled availability for your choices.";
      need(id, "NOT_FOUND", message, 404);
      const { slots } = await domain.scheduling.read(actor, "schedule-slots", null, { ...filter, hostId: id });
      need(slots.length > 0, "NOT_FOUND", message, 404);
      const host = await db.prepare(
        `SELECT h.user_id,h.display_name,h.biography,h.languages,h.formats,h.styles,
           ${hostInterestsSql} AS interests
         ${supplyJoins}
         WHERE h.user_id=? AND ${approvedSupply} AND c.experience=? AND c.expires_at>?
         AND NOT EXISTS(SELECT 1 FROM mp_blocks WHERE
           (owner_id=? AND blocked_id=h.user_id) OR (owner_id=h.user_id AND blocked_id=?))`,
      ).bind(id, filter.experience, (context.clock || Date.now)(), actor.id, actor.id).first();
      need(host, "NOT_FOUND", message, 404);
      hosts = [host];
    } else {
      hosts = await service.read(actor, resource, id, filter);
    }
    if (!hosts.length) return [];
    const hostIds = hosts.map(({ user_id }) => user_id);
    const intros = (
      await db
        .prepare(
          `WITH ranked AS (
             SELECT host_id,id,content_type,transcript,duration_seconds,
               ROW_NUMBER() OVER (PARTITION BY host_id ORDER BY created_at DESC,id) AS position
             FROM mp_intro_media WHERE status='APPROVED' AND host_id IN (SELECT value FROM json_each(?))
           )
           SELECT intro.host_id,intro.id,intro.content_type,intro.transcript,intro.duration_seconds,
             track.language AS caption_language FROM ranked intro
           LEFT JOIN mp_intro_captions track ON track.intro_id=intro.id
           WHERE intro.position=1`,
        )
        .bind(JSON.stringify(hostIds))
        .all()
    ).results;
    const introsByHost = new Map(intros.map((intro) => [intro.host_id, intro]));
    let profiles = await domain.experience.profiles(
      actor,
      hosts.map((host) => ({
        ...host,
        intro: introsByHost.get(host.user_id) || null,
      })),
    );
    if (domain.walletSimulation) {
      const [rates, ratings] = await Promise.all([
        currentHostRatesForHosts(db, hostIds),
        simulatedReviewStatisticsForHosts(db, hostIds),
      ]);
      profiles = profiles.map((profile) => {
        const rate = rates.get(profile.user_id);
        return { ...profile, rateCents: rate.rateCents, pricingTier: rate.tier,
          simulatedRatings: ratings.get(profile.user_id) };
      });
    }
    return scheduled ? profiles[0] : profiles;
  }
  if (resource === "host-quality")
    return domain.experience.quality(actor, id || actor.id);
  if (resource === "host-quality-metrics")
    return domain.operations.hostQuality(actor, filter);
  if (resource === "transfers") return domain.payouts.read(actor);
  if (resource === "privacy") return domain.privacy.queue(actor, filter.page);
  if (["operations-summary", "accounts", "booking-oversight", "availability"].includes(resource))
    return domain.console.read(actor, resource, filter.page);
  if (resource === "host-draft") return domain.experience.draft(actor);
  if (resource === "photos" || resource === "my-photos")
    return domain.experience.photos(actor, resource === "photos", filter.page);
  if (resource === "analytics") {
    // The existing report authorizes admin + fresh MFA and validates the window.
    // Keep simulated activity and provider financial figures strictly separate.
    const report = await domain.operations.analytics(actor, filter);
    if (!domain.walletSimulation) return report;
    const wallet = await db.prepare(`
      SELECT COUNT(*) AS calls,
        COUNT(CASE WHEN c.usage_ms>0 THEN 1 END) AS connected,
        COALESCE(SUM(c.usage_ms),0) AS usageMs,
        COUNT(g.booking_id) AS guarantees
      FROM mp_bookings b JOIN mp_wallet_calls c ON c.booking_id=b.id
      LEFT JOIN mp_wallet_guarantees g ON g.booking_id=b.id
      WHERE b.created_at>=? AND b.created_at<?`).bind(report.from,report.to).first();
    return { ...report, wallet };
  }
  if (resource === "financial-exceptions")
    return domain.operations.financialExceptions(actor);
  if (resource === "alerts") return domain.operations.alerts(actor);
  if (resource === "host-earnings") {
    await service.authorize(actor, ["host"]);
    const rows = (
      await db
        .prepare(
          "SELECT l.account,SUM(l.credit_cents-l.debit_cents) amount FROM mp_ledger_entries l JOIN mp_bookings b ON b.id=l.booking_id WHERE b.host_id=? AND l.account IN ('host_base_payable','host_tip_payable') GROUP BY l.account",
        )
        .bind(actor.id)
        .all()
    ).results;
    const amounts = Object.fromEntries(
      rows.map((row) => [row.account, row.amount]),
    );
    if (domain.walletSimulation) {
      const walletEarnings = await db.prepare(
        `SELECT COALESCE(SUM(w.host_cents),0) baseCents,COALESCE(SUM(w.tip_cents),0) tipCents,
        COALESCE(SUM(CASE WHEN w.host_cents<0 THEN -w.host_cents ELSE 0 END),0) adjustmentsCents,
        (SELECT COALESCE(SUM(usage_ms),0) FROM mp_wallet_calls WHERE host_id=? AND status='ENDED') billableMs
        FROM mp_wallet_ledger w JOIN mp_bookings b ON b.id=w.booking_id WHERE b.host_id=?`,
      ).bind(actor.id, actor.id).first();
      return { ...walletEarnings,
        pendingPayoutCents: walletEarnings.baseCents + walletEarnings.tipCents,
        paidOutCents: 0, currency: "USD", simulated: true, payoutsEnabled: false };
    }
    return {
      currency: "USD",
      baseCents: amounts.host_base_payable || 0,
      tipCents: amounts.host_tip_payable || 0,
      payoutsEnabled: false,
    };
  }
  if (resource === "favourites") {
    await service.authorize(actor);
    return (
      await db
        .prepare(
          "SELECT h.user_id,h.display_name,h.biography,h.languages,h.formats,h.styles FROM mp_favourites f JOIN mp_host_profiles h ON h.user_id=f.host_id WHERE f.customer_id=? AND h.status='APPROVED'",
        )
        .bind(actor.id)
        .all()
    ).results;
  }
  if (resource === "receipt") {
    const booking = await service.read(actor, "booking", id);
    if (booking.quote.model === "metered-wallet") {
      need(domain.walletSimulation, "WALLET_DISABLED", "The simulated wallet is disabled.", 503);
      const call = await domain.wallet.read(actor, "wallet-call", id);
      return { booking, payment: null, paymentState: "SIMULATED", simulated: true, guarantee: call?.guarantee ?? null,
        receipt: { baseCharge: call?.chargeCents ?? 0, baseRefund: call?.refundCents ?? 0,
          tipCharge: call?.tipPrincipalCents ?? 0, tipRefund: call?.tipRefundCents ?? 0,
          net: (call?.chargeCents ?? 0) - (call?.refundCents ?? 0) + (call?.tipCents ?? 0),
          deliveredMs: call?.usageMs ?? 0, currency: booking.currency },
      };
    }
    const payment = await db
      .prepare(
        "SELECT id,status,amount_cents,currency,provider_id FROM mp_payments WHERE booking_id=?",
      )
      .bind(id)
      .first();
    const tip = await db
      .prepare("SELECT id,status,amount_cents FROM mp_tips WHERE booking_id=?")
      .bind(id)
      .first();
    const baseCharge =
      payment && ["CAPTURED", "REFUNDED", "DISPUTED"].includes(payment.status)
        ? payment.amount_cents
        : 0;
    const refundTotal = payment
      ? await db
          .prepare(
            "SELECT refunded_cents FROM mp_payment_refund_totals WHERE payment_id=?",
          )
          .bind(payment.id)
          .first()
      : null;
    const baseRefund =
      refundTotal?.refunded_cents ??
      (payment?.status === "REFUNDED" ? baseCharge : 0);
    const tipCharge =
      tip && ["CAPTURED", "REFUNDED"].includes(tip.status)
        ? tip.amount_cents
        : 0;
    const tipRefundTotal = tip
      ? await db
          .prepare(
            "SELECT refunded_cents FROM mp_tip_refund_totals WHERE tip_id=?",
          )
          .bind(tip.id)
          .first()
      : null;
    const tipRefund =
      tipRefundTotal?.refunded_cents ??
      (tip?.status === "REFUNDED" ? tipCharge : 0);
    return {
      booking,
      payment,
      paymentState:
        baseRefund > 0 && baseRefund < baseCharge
          ? "PARTIALLY_REFUNDED"
          : payment?.status || "UNPAID",
      receipt: {
        baseCharge,
        baseRefund,
        tipCharge,
        tipRefund,
        net: baseCharge - baseRefund + tipCharge - tipRefund,
        currency: booking.currency,
      },
    };
  }
  return service.read(actor, resource, id, filter);
}
export async function actMarketplace(context, action, payload, key) {
  const { service, actor, db, config } = context,
    domain = marketplaceServices(context);
  await service.authorize(actor);
  need(
    typeof key === "string" && key.length > 0 && key.length <= 128,
    "IDEMPOTENCY_REQUIRED",
    "A request key is required.",
    400,
  );
  if (action === "beta-invite" || action === "beta-revoke") return invitations(context,action,payload);
  if (walletActions.has(action) || pricingTierActions.has(action)) {
    need(domain.walletSimulation, "WALLET_DISABLED", "The simulated wallet is disabled.", 503);
    return walletActions.has(action)
      ? domain.wallet.act(actor, action, payload, key)
      : domain.pricingTiers.act(actor, action, payload, key);
  }
  if (schedulingActions.has(action)) {
    if (action === "schedule-check-in") {
      if (domain.walletSimulation) await domain.wallet.expire();
      await domain.sessions.expire({ deferCleanup: true });
    }
    return domain.scheduling.act(actor, action, payload, key);
  }
  if (["reserve", "replace-host"].includes(action)) {
    if (domain.walletSimulation) await domain.wallet.expire();
    await domain.sessions.expire({ deferCleanup: true });
  } else if (typeof payload.bookingId === "string" && payload.bookingId.length > 0) {
    if (domain.walletSimulation) await domain.wallet.expire({ actorId: actor.id, bookingId: payload.bookingId });
    await domain.sessions.expire({ actorId: actor.id, bookingId: payload.bookingId });
  }
  if (action === "track") {
    const simulatedEvent = {
      experience_selected: "wallet_experience_selected",
      host_viewed: "wallet_host_viewed",
      rebook_started: "wallet_rebook_started",
      funding_selected: "wallet_funding_selected",
    }[payload.name];
    return domain.walletSimulation && typeof simulatedEvent === "string"
      ? domain.operations.record(actor, { ...payload, name: simulatedEvent }, key, { server: true })
      : domain.operations.record(actor, payload, key);
  }
  if (guestInvitationActions.has(action)) {
    requireGuestInvitations(config);
    return createGuestInvitations(db, {
      clock: context.clock,
      signingSecret: config.MARKETPLACE_SESSION_SECRET,
    }).act(actor, action, payload.bookingId, key);
  }
  if (guestReportActions.has(action)) {
    const roles = await service.authorize(actor, ["safety", "admin"], true);
    return createGuestInvitations(db, { clock: context.clock }).actReport(actor, action, payload, {
      canReassign: roles.includes("admin"),
      policy: privacyPolicyFromConfig(config),
    });
  }
  if (action === "replace-host")
    return domain.experience.replace(actor, payload.bookingId);
  if (action === "host-draft")
    return domain.experience.saveDraft(actor, payload);
  if (action === "photo-review")
    return domain.experience.photoReview(actor, payload);
  if (action === "withdraw-media")
    return withdrawMedia(db, actor, payload, context.clock);
  if (action === "privacy-request")
    return domain.privacy.request(actor, payload, key);
  if (action === "privacy-hold")
    return domain.privacy.hold(actor, payload, key);
  if (action === "privacy-retry") return domain.privacy.retry(actor, payload);
  if (action === "transfer-request")
    return domain.payouts.request(actor, payload, key);
  if (action === "transfer-approve")
    return domain.payouts.approve(actor, payload.batchId);
  if (action === "transfer-dispatch")
    return domain.payouts.dispatch(actor, payload.batchId);
  if (action === "transfer-reconcile")
    return domain.payouts.reconcile(actor, payload.batchId);
  if (action === "transfer-cancel")
    return domain.payouts.cancel(actor, payload.batchId);
  if (action === "account-status")
    return domain.console.accountStatus(actor, payload);
  if (action === "refund-decision")
    return domain.payments.reviewRefund(actor, payload, key);
  if (onboardingActions.has(action))
    return domain.onboarding.act(actor, action, payload, key);
  let result;
  if (action === "room-token")
    return domain.sessions.roomToken(actor, payload.bookingId);
  if (action === "end-session") {
    const booking = await service.read(actor, "booking", payload.bookingId);
    if (booking.quote.model === "metered-wallet")
      return domain.wallet.act(actor, "wallet-end", payload, key);
    return domain.sessions.endSession(actor, payload.bookingId);
  }
  if (action === "checkout" || action === "tip") {
    if (action === "checkout") {
      const booking = await service.read(actor, "booking", payload.bookingId);
      need(booking.quote.model !== "metered-wallet", "WALLET_REQUIRED", "This reservation uses only the simulated wallet.", 409);
      await domain.operations.record(
        actor,
        { name: "checkout_started", bookingId: payload.bookingId },
        "checkout:" + payload.bookingId,
        { server: true },
      );
    }
    result =
      action === "checkout"
        ? await domain.payments.checkout(actor, payload.bookingId)
        : await domain.payments.tip(
            actor,
            payload.bookingId,
            payload.cents,
            key,
          );
    return {
      ...result,
      publishableKey:
        typeof config.STRIPE_SANDBOX_PUBLISHABLE_KEY === "string" &&
        config.STRIPE_SANDBOX_PUBLISHABLE_KEY.startsWith("pk_test_")
          ? config.STRIPE_SANDBOX_PUBLISHABLE_KEY
          : null,
    };
  }
  if (action === "refund-dispatch")
    return domain.payments.dispatchRefund(actor, payload.refundId);
  if (action === "tip-refund")
    return domain.payments.refundTip(actor, payload.bookingId);
  if (action === "reconcile")
    return domain.payments.reconcile(actor, payload.paymentId);
  if (action === "reserve") {
    await domain.operations.startMatch(actor, key, payload.experience);
    try {
      result = await service.act(actor, action, payload, key);
      await domain.operations.finishMatch(actor, key, {
        bookingId: result.booking.id,
        outcome: "OFFERED",
      });
    } catch (error) {
      await domain.operations.finishMatch(actor, key, {
        outcome: error.code === "NO_MATCH" ? "NO_MATCH" : "FAILED",
      });
      throw error;
    }
  } else result = await service.act(actor, action, payload, key);
  if (action === "report" && payload.urgent && payload.bookingId) {
    if (!(await domain.wallet.endForSafety(payload.bookingId)))
      await domain.sessions.endSession(actor, payload.bookingId, "SAFETY");
  }
  if (action === "block") {
    const live = (
      await db
        .prepare(
          "SELECT id FROM mp_bookings WHERE status IN ('READY','LIVE') AND ((customer_id=? AND host_id=?) OR (host_id=? AND customer_id=?))",
        )
        .bind(actor.id, payload.userId, actor.id, payload.userId)
        .all()
    ).results;
    for (const booking of live)
      if (!(await domain.wallet.endForSafety(booking.id)))
        await domain.sessions.endSession(actor, booking.id, "SAFETY");
  }
  const event = {
    reserve: "match_offered",
    accept: "host_accepted",
    decline: "host_declined",
    review: "review_submitted",
    favourite: "favourite_added",
    "refund-request": "refund_requested",
    report: "report_submitted",
  }[action];
  if (event) {
    try {
      await domain.operations.record(
        actor,
        {
          name: event,
          bookingId: payload.bookingId || result.booking?.id,
          experience: payload.experience,
        },
        fingerprint(key + ":" + event),
        { server: true },
      );
    } catch {
      /* Business records remain authoritative if optional event projection fails. */
    }
  }
  if (action === "review" && typeof payload.worthIt === "boolean")
    await domain.operations.record(
      actor,
      { name: "worth_it_answered", bookingId: payload.bookingId },
      "worth-it:" + payload.bookingId,
      { server: true },
    );
  return result;
}
export async function boundedJson(request, limit = 12000) {
  need(
    request.headers.get("content-type")?.startsWith("application/json"),
    "JSON_REQUIRED",
    "JSON is required.",
    415,
  );
  const reader = request.body?.getReader();
  need(reader, "VALIDATION", "A request body is required.", 400);
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new MarketplaceError("TOO_LARGE", "The request is too large.", 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new MarketplaceError("VALIDATION", "Valid JSON is required.", 400);
  }
}
