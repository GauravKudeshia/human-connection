import { satisfactionRefundDeadline as demoGuaranteeDeadline } from "./refund-policy.mjs";
export { demoGuaranteeDeadline };
// This repository is a simulator. No flag in user input can enable a provider.
export const DEMO_RUNTIME = Object.freeze({
  mode: "demo",
  joinDeadlineMs: 3 * 60_000,
});
export const TERMINAL = Object.freeze([
  "COMPLETED",
  "PARTIAL_DELIVERY",
  "CANCELLED",
  "DECLINED",
  "EXPIRED",
  "FAILED_SERVICE",
]);
export const isTerminal = (status) => TERMINAL.includes(status);
export function isDemoGuaranteeEligible(booking, now = Date.now(), refund = null) {
  const deadline = demoGuaranteeDeadline(booking?.endedAt);
  // A timely request keeps its guarantee while awaiting review.
  const requestedAt = refund?.bookingId === booking?.id &&
    refund?.status === "OPEN" && Number.isFinite(refund.createdAt) &&
    refund.createdAt >= booking.endedAt && refund.createdAt <= now
      ? refund.createdAt : now;
  return isTerminal(booking?.status) &&
    booking.payment === "SIMULATED_SUCCEEDED" &&
    deadline !== null && Number.isFinite(now) && now >= booking.endedAt && requestedAt <= deadline;
}
export const hasPendingReviews = (state) =>
  state.reports.some((report) => report.status !== "CLOSED") ||
  state.refunds.some((refund) => refund.status === "OPEN");
export const priceFor = (duration) =>
  duration === 15 ? 1000 : duration === 30 ? 1800 : null;
export const DEMO_CAPABILITIES = Object.freeze({
  demo: true,
  livePaymentsEnabled: false,
  liveCallsEnabled: false,
  staffSafetyEnabled: false,
});
