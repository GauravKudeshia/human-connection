import { experiences, stylesFor } from "../catalog.mjs";
import { normalizeLanguageTag } from "../conversation-languages.mjs";

export const BETA_PRICE_POLICY = Object.freeze({
  version: "beta-usd-2026-11-14",
  currency: "USD",
  prices: Object.freeze({ 15: 1000, 30: 1800 }),
  hostShareBasisPoints: 7000,
  quoteTtlMs: 180_000,
});
export const WALLET_PRICE_POLICY = Object.freeze({
  model: "metered-wallet",
  version: "wallet-usd-v1",
  currency: "USD",
  starterRateCents: 29,
  establishedRateCents: 40,
  hostShareBasisPoints: 8000,
});

export function walletSimulationEnabled(config) {
  return config.MARKETPLACE_MODE === "staging" &&
    config.MARKETPLACE_WALLET_SIMULATION === "true";
}

export const safeWalletRate = (cents) => Number.isSafeInteger(cents) && cents > 0;

export function walletQuoteFor(input, host = {}) {
  const { model, version, currency, hostShareBasisPoints, starterRateCents } = WALLET_PRICE_POLICY;
  const rateCents = host.rateCents ?? starterRateCents;
  if (!safeWalletRate(rateCents)) throw new Error("Invalid per-minute rate.");
  return Object.freeze({
    ...quoteFor(input),
    model, version, currency, hostShareBasisPoints, rateCents,
    tier: host.tier ?? "STARTER",
    baseCents: 0, totalCents: 0,
  });
}

export function usageCharge(rateCents, milliseconds) {
  if (!safeWalletRate(rateCents) || !Number.isSafeInteger(milliseconds) || milliseconds < 0)
    throw new Error("Invalid metered usage.");
  const cents = (BigInt(rateCents) * BigInt(milliseconds) + 30_000n) / 60_000n;
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Metered charge exceeds supported precision.");
  return Number(cents);
}

export function affordableUsageMs(rateCents, cents) {
  if (!safeWalletRate(rateCents) || !Number.isSafeInteger(cents) || cents < 0)
    throw new Error("Invalid amount for estimating usage.");
  return Number((BigInt(cents) * 60_000n + 29_999n) / BigInt(rateCents));
}
export function quoteFor(input, policy = BETA_PRICE_POLICY) {
  const {
    experience,
    duration,
    format,
    style = null,
    now = Date.now(),
  } = input;
  const language = normalizeLanguageTag(input.language);
  if (
    !experiences.some((item) => item.id === experience) ||
    ![15, 30].includes(duration) ||
    !["audio", "video"].includes(format) ||
    !language ||
    (style && !stylesFor(experience).some((item) => item.id === style))
  )
    throw new Error(
      "Choose a supported experience, style, time, format and language.",
    );
  const baseCents = policy.prices[duration];
  if (
    policy.currency !== "USD" ||
    typeof policy.version !== "string" ||
    !Number.isSafeInteger(baseCents) ||
    baseCents <= 0 ||
    baseCents > 100_000 ||
    !Number.isInteger(policy.hostShareBasisPoints) ||
    policy.hostShareBasisPoints < 0 ||
    policy.hostShareBasisPoints > 10_000 ||
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(policy.quoteTtlMs) ||
    policy.quoteTtlMs <= 0 ||
    policy.quoteTtlMs > 180_000
  )
    throw new Error("The server price policy is unavailable.");
  return Object.freeze({
    id: crypto.randomUUID(),
    experience,
    style,
    duration,
    format,
    language,
    currency: policy.currency,
    baseCents,
    discountCents: 0,
    taxCents: 0,
    taxStatus: "not-configured",
    totalCents: baseCents,
    version: policy.version,
    hostShareBasisPoints: policy.hostShareBasisPoints,
    expiresAt: now + policy.quoteTtlMs,
  });
}
export function allocationFor(
  totalCents,
  basisPoints = BETA_PRICE_POLICY.hostShareBasisPoints,
) {
  if (
    !Number.isSafeInteger(totalCents) ||
    totalCents < 0 ||
    !Number.isInteger(basisPoints) ||
    basisPoints < 0 ||
    basisPoints > 10_000
  )
    throw new Error("Invalid integer allocation.");
  const hostCents = Number(
    (BigInt(totalCents) * BigInt(basisPoints) + 5000n) / 10_000n,
  );
  return { hostCents, platformCents: totalCents - hostCents };
}
