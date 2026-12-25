import assert from "node:assert/strict";
import test from "node:test";
import {
  compareFundingPatterns,
  estimateFundingFee,
  estimateWalletContribution,
  resolveFundingFee,
} from "../lib/marketplace/wallet-fees.mjs";

test("funding fees are assessed once per external transaction and rounded independently", () => {
  const [single10, split10, single20, split20] = compareFundingPatterns();
  assert.equal(single10.grossFundingCents, 1000);
  assert.equal(split10.grossFundingCents, 1000);
  assert.equal(single20.grossFundingCents, 2000);
  assert.equal(split20.grossFundingCents, 2000);
  assert.equal(single10.processingExpenseCents, 59);
  assert.equal(split10.processingExpenseCents, 90);
  assert.equal(single20.processingExpenseCents, 88);
  assert.equal(split20.processingExpenseCents, 180);
  assert.equal(split10.processingExpenseCents - single10.processingExpenseCents, 31);
  assert.equal(split20.processingExpenseCents - single20.processingExpenseCents, 92);
  const [custom] = compareFundingPatterns([{ label: "Custom", depositsCents: [1234] }]);
  assert.equal(custom.processingExpenseCents, 66);
});

test("fee policies configure the fixed component, percentage, rounding and currency", () => {
  const illustrative = { processorBasisPoints: 290, processorFixedCents: 0 };
  assert.equal(estimateFundingFee(500, illustrative), 15);
  assert.equal(estimateFundingFee(500, { ...illustrative, rounding: "half-even" }), 14);
  assert.equal(estimateFundingFee(1500, { ...illustrative, rounding: "half-even" }), 44);
  assert.equal(estimateFundingFee(500, { ...illustrative, rounding: "floor" }), 14);
  assert.equal(estimateFundingFee(600, { ...illustrative, rounding: "ceil" }), 18);
  const [result] = compareFundingPatterns([{ label: "Illustrative JPY", depositsCents: [3000, 1500] }], {
    version: "test-jpy", currency: "JPY", minorUnitDigits: 0,
    processorBasisPoints: 350, processorFixedCents: 0,
    marketplaceBasisPoints: 0, marketplaceFixedCents: 20,
  });
  assert.equal(result.currency, "JPY");
  assert.equal(result.feePolicyVersion, "test-jpy");
  assert.equal(result.processingExpenseCents, 158);
  assert.equal(result.marketplaceExpenseCents, 40);
});

test("reported fees can replace illustrative estimates without treating zero as missing", () => {
  assert.deepEqual(resolveFundingFee(1000), {
    currency: "USD", feePolicyVersion: "illustration-usd-2026-12", processingExpenseCents: 59,
    feeSource: "illustrative-estimate", providerTransactionId: null,
  });
  assert.deepEqual(resolveFundingFee(1000, undefined, { currency: "USD", transactionId: "txn_test", feeCents: 0 }), {
    currency: "USD", feePolicyVersion: "illustration-usd-2026-12", processingExpenseCents: 0,
    feeSource: "provider-reported", providerTransactionId: "txn_test",
  });
  assert.throws(() => resolveFundingFee(1000, undefined, { currency: "CAD", transactionId: "txn_test", feeCents: 0 }), /currency/);
  assert.throws(() => resolveFundingFee(1000, undefined, { currency: "USD", feeCents: 21 }), /transaction/);
});

test("payout, media, refunds, dispute and fraud assumptions reduce contribution separately", () => {
  const data = {
    grossCommissionCents: 116,
    fundingPattern: { label: "$10", depositsCents: [1000] },
    payoutAmountsCents: [464], twoParticipantMs: 20 * 60_000,
    mediaMicrosPerParticipantMinute: 3000, supportCents: 4,
    refundCount: 1, disputeCount: 1, expectedRefundAndFraudLossCents: 3, allocatedAcquisitionCents: 1,
  };
  const policy = { payoutBasisPoints: 25, payoutFixedCents: 25, refundFixedCents: 2, disputeFixedCents: 2 };
  const result = estimateWalletContribution(data, policy);
  assert.equal(result.grossFundingCents, 1000);
  assert.equal(result.grossCommissionCents, 116);
  assert.deepEqual(result.expenses, {
    processingExpenseCents: 59, marketplaceExpenseCents: 0, payoutExpenseCents: 26, mediaCents: 12,
    supportCents: 4, refundExpenseCents: 2, disputeExpenseCents: 2,
    expectedRefundAndFraudLossCents: 3, allocatedAcquisitionCents: 1,
  });
  assert.equal(result.contributionCents, 7);
  const withGuest = estimateWalletContribution({ ...data, twoParticipantMs: 0, threeParticipantMs: 20 * 60_000 }, policy);
  assert.equal(withGuest.expenses.mediaCents, 18);
  assert.equal(withGuest.contributionCents, 1);
  assert.equal(estimateWalletContribution({ ...data, fundingPattern: null }, policy).expenses.processingExpenseCents, 0);
});

test("fee models reject unsupported rounding, invalid units and overflowing totals", () => {
  assert.throws(() => estimateFundingFee(500.2), /integer/);
  assert.throws(() => estimateFundingFee(500, { processorBasisPoints: -9 }), /basis points/);
  assert.throws(() => estimateFundingFee(500, { processorBasisPoints: 10_001 }), /10000/);
  assert.throws(() => estimateFundingFee(500, { rounding: "unsupported" }), /rounding/);
  assert.throws(() => estimateFundingFee(500, { minorUnitDigits: 4 }), /currency/);
  assert.throws(() => compareFundingPatterns([{ label: "Invalid", depositsCents: [] }]), /one deposit/);
  assert.throws(() => compareFundingPatterns([{ label: "Overflow", depositsCents: [Number.MAX_SAFE_INTEGER, 1] }]), /Total amount/);
});
