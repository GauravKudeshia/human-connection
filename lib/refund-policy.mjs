// Receipts use UTC. A claim is timely through the end of the seventh
// calendar day following the session's authoritative end timestamp.
export function satisfactionRefundDeadline(endedAt) {
  if (!Number.isFinite(endedAt)) return null;
  const ended = new Date(endedAt);
  if (!Number.isFinite(ended.getTime())) return null;
  ended.setUTCHours(0, 0, 0, 0);
  ended.setUTCDate(ended.getUTCDate() + 8);
  const deadline = ended.getTime() - 1;
  return Number.isFinite(deadline) ? deadline : null;
}
