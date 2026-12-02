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
// The demo receipt uses UTC, so the seventh following calendar day ends at
// 23:59:59.999 UTC regardless of the visitor's local time zone.
export function demoGuaranteeDeadline(endedAt) {
  if (!Number.isFinite(endedAt)) return null;
  const ended = new Date(endedAt);
  if (!Number.isFinite(ended.getTime())) return null;
  ended.setUTCHours(0, 0, 0, 0);
  ended.setUTCDate(ended.getUTCDate() + 8);
  const deadline = ended.getTime() - 1;
  return Number.isFinite(deadline) ? deadline : null;
}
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
