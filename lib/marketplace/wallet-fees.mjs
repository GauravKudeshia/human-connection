// All monetary fields use the selected currency's integer minor units.
export const ILLUSTRATIVE_WALLET_FEE_POLICY = Object.freeze({
  version: "illustration-usd-2026-12",
  currency: "USD",
  minorUnitDigits: 2,
  rounding: "half-up",
  processorBasisPoints: 290,
  processorFixedCents: 30,
  marketplaceBasisPoints: 0,
  marketplaceFixedCents: 0,
  payoutBasisPoints: 0,
  payoutFixedCents: 0,
  refundFixedCents: 0,
  disputeFixedCents: 0,
});

export const DEFAULT_FUNDING_PATTERNS = Object.freeze([
  Object.freeze({ label: "$10 once", depositsCents: Object.freeze([1000]) }),
  Object.freeze({ label: "$5 twice", depositsCents: Object.freeze([500, 500]) }),
  Object.freeze({ label: "$20 once", depositsCents: Object.freeze([2000]) }),
  Object.freeze({ label: "$5 four times", depositsCents: Object.freeze([500, 500, 500, 500]) }),
]);

const minorAmount = (value, label, minimum = 0) => {
  if (!Number.isSafeInteger(value) || value < minimum)
    throw new RangeError(`${label} must be an integer of at least ${minimum}.`);
  return value;
};

function feePolicy(policy) {
  const applied = { ...ILLUSTRATIVE_WALLET_FEE_POLICY, ...policy };
  if (
    typeof applied.version !== "string" || !applied.version.trim() ||
    typeof applied.currency !== "string" || !/^[A-Z]{3}$/.test(applied.currency) ||
    !Number.isInteger(applied.minorUnitDigits) || applied.minorUnitDigits < 0 || applied.minorUnitDigits > 3 ||
    !["half-up", "half-even", "floor", "ceil"].includes(applied.rounding)
  ) throw new RangeError("Invalid fee policy version, currency or rounding.");
  return applied;
}

function roundRatio(numerator, denominator, rounding) {
  const whole = numerator / denominator;
  const remainder = numerator % denominator;
  const twice = 2n * remainder;
  if (
    (rounding === "ceil" && remainder !== 0n) ||
    (rounding === "half-up" && twice >= denominator) ||
    (rounding === "half-even" && (twice > denominator || (twice === denominator && whole % 2n === 1n)))
  ) return whole + 1n;
  return whole;
}

function transactionFee(amount, rate, fixed, rounding) {
  minorAmount(amount, "Transaction amount", 1);
  minorAmount(rate, "Fee basis points");
  minorAmount(fixed, "Fixed fee");
  if (rate > 10_000) throw new RangeError("Fee basis points cannot exceed 10000.");
  return minorAmount(
    Number(roundRatio(BigInt(amount) * BigInt(rate), 10_000n, rounding) + BigInt(fixed)),
    "Transaction fee",
  );
}

export function estimateFundingFee(cents, policy = ILLUSTRATIVE_WALLET_FEE_POLICY) {
  const { processorBasisPoints, processorFixedCents, rounding } = feePolicy(policy);
  return transactionFee(cents, processorBasisPoints, processorFixedCents, rounding);
}

// Only pass `actual` from a verified provider response with a known transaction.
export function resolveFundingFee(cents, policy = ILLUSTRATIVE_WALLET_FEE_POLICY, actual = null) {
  const applied = feePolicy(policy);
  const estimatedCents = estimateFundingFee(cents, applied);
  if (actual && (
    actual.currency !== applied.currency ||
    typeof actual.transactionId !== "string" || !actual.transactionId.trim()
  )) throw new RangeError("Reported fee must match the quote currency and identify its transaction.");
  return {
    currency: applied.currency,
    feePolicyVersion: applied.version,
    processingExpenseCents: actual ? minorAmount(actual.feeCents, "Reported fee") : estimatedCents,
    feeSource: actual ? "provider-reported" : "illustrative-estimate",
    providerTransactionId: actual?.transactionId ?? null,
  };
}

function sumAmounts(amounts) {
  return minorAmount(amounts.reduce((total, amount) => total + amount, 0), "Total amount");
}

export function compareFundingPatterns(
  patterns = DEFAULT_FUNDING_PATTERNS,
  policy = ILLUSTRATIVE_WALLET_FEE_POLICY,
) {
  const applied = feePolicy(policy);
  if (!Array.isArray(patterns)) throw new TypeError("Funding patterns must be a list.");
  return patterns.map(({ label, depositsCents }) => {
    if (typeof label !== "string" || !label.trim() || !Array.isArray(depositsCents) || !depositsCents.length)
      throw new TypeError("Each funding pattern needs a label and at least one deposit.");
    const processingFees = depositsCents.map((cents) => estimateFundingFee(cents, applied));
    const marketplaceFees = depositsCents.map((cents) => transactionFee(
      cents, applied.marketplaceBasisPoints, applied.marketplaceFixedCents, applied.rounding,
    ));
    return {
      label,
      depositsCents: [...depositsCents],
      depositCount: depositsCents.length,
      grossFundingCents: sumAmounts(depositsCents),
      processingExpenseCents: sumAmounts(processingFees),
      marketplaceExpenseCents: sumAmounts(marketplaceFees),
      currency: applied.currency,
      feePolicyVersion: applied.version,
    };
  });
}

export function estimateWalletContribution({
  grossCommissionCents,
  fundingPattern = null,
  payoutAmountsCents = [],
  twoParticipantMs = 0,
  threeParticipantMs = 0,
  mediaMicrosPerParticipantMinute = 0,
  supportCents = 0,
  refundCount = 0,
  disputeCount = 0,
  expectedRefundAndFraudLossCents = 0,
  allocatedAcquisitionCents = 0,
}, policy = ILLUSTRATIVE_WALLET_FEE_POLICY) {
  const applied = feePolicy(policy);
  if (!Array.isArray(payoutAmountsCents)) throw new TypeError("Payout amounts must be a list.");
  for (const [label, amount] of Object.entries({
    grossCommissionCents, twoParticipantMs, threeParticipantMs, mediaMicrosPerParticipantMinute,
    supportCents, refundCount, disputeCount, expectedRefundAndFraudLossCents, allocatedAcquisitionCents,
    refundFixedCents: applied.refundFixedCents, disputeFixedCents: applied.disputeFixedCents,
  })) minorAmount(amount, label);

  const combinedParticipantMs = 2n * BigInt(twoParticipantMs) + 3n * BigInt(threeParticipantMs);
  const mediaCents = minorAmount(Number(roundRatio(
    BigInt(mediaMicrosPerParticipantMinute) * combinedParticipantMs,
    60_000n * 1_000_000n / (10n ** BigInt(applied.minorUnitDigits)),
    applied.rounding,
  )), "Media cost");
  const [funding] = compareFundingPatterns(fundingPattern ? [fundingPattern] : [], applied);
  const expenses = {
    processingExpenseCents: funding?.processingExpenseCents ?? 0,
    marketplaceExpenseCents: funding?.marketplaceExpenseCents ?? 0,
    payoutExpenseCents: sumAmounts(payoutAmountsCents.map((cents) => transactionFee(
      cents, applied.payoutBasisPoints, applied.payoutFixedCents, applied.rounding,
    ))),
    mediaCents,
    supportCents,
    refundExpenseCents: minorAmount(refundCount * applied.refundFixedCents, "Refund expense"),
    disputeExpenseCents: minorAmount(disputeCount * applied.disputeFixedCents, "Dispute expense"),
    expectedRefundAndFraudLossCents,
    allocatedAcquisitionCents,
  };
  return {
    currency: applied.currency,
    grossFundingCents: funding?.grossFundingCents ?? 0,
    grossCommissionCents,
    expenses,
    contributionCents: grossCommissionCents - sumAmounts(Object.values(expenses)),
  };
}
