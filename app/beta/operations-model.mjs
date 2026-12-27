const day = 86400000;
const dateLabel = ms => new Date(ms).toISOString().slice(0, 10);

export function reportingDates(days = 30, now = Date.now()) {
  return { from: dateLabel(now - (days - 1) * day), to: dateLabel(now) };
}

export function reportingWindow({ from, to }, now = Date.now()) {
  const start = Date.parse(from + "T00:00:00Z");
  const last = Date.parse(to + "T00:00:00Z");
  if (!Number.isFinite(start) || !Number.isFinite(last) || dateLabel(start) !== from || dateLabel(last) !== to)
    return { error: "Choose both dates in UTC." };
  if (last < start) return { error: "Choose an end date on or after the start date." };
  if (last > now) return { error: "The end date cannot be in the future." };
  if (last - start >= 366 * day) return { error: "Choose up to 366 calendar days, including both dates." };
  // A missing end is the server clock. Never request tomorrow or include
  // Date.now() in the resource key, which would trigger a render/fetch loop.
  return { filters: to === dateLabel(now) ? { from: start } : { from: start, to: last + day } };
}

const sections = [
  ["Hosts", "host_reviewer", [
    ["applications", "Host reviews", "No host applications yet."],
    ["intros", "Introductions", "No introduction clips to review."],
    ["photos", "Profile photos", "No profile photos to review."],
    ["appeals", "Appeals", "No host appeals to review."],
    ["review-moderation", "Pending reviews", "No written reviews awaiting moderation."],
    ["review-published", "Published reviews", "No published reviews yet."],
  ]],
  ["Trust & safety", "safety", [
    ["safety", "Safety", "No open safety cases."],
    ["demo-guest-reports", "Guest test reports", "No guest reports to review."],
    ["safety-history", "Closed cases", "No closed cases yet."],
    ["accounts", "Account status", "No accounts in your review scope."],
  ]],
  ["Operations", "admin", [
    ["booking-oversight", "Bookings", "No bookings recorded."],
    ["availability", "Host availability", "No host profiles yet."],
    ["privacy", "Privacy requests", "No privacy requests recorded."],
    ["analytics", "Analytics"],
    ["release-readiness", "Service health"],
  ]],
  ["Payments", "finance", [
    ["refunds", "Refunds", "No provider refunds recorded."],
    ["financial-exceptions", "Payment exceptions"],
    ["transfers", "Sandbox transfers"],
    ["wallet-finance", "Wallet accounting", null, true],
  ]],
  ["Pricing", "admin", [
    ["pricing-applications", "Host pricing", "No pricing applications to review.", true],
    ["pricing-appeals", "Pricing appeals", "No pricing appeals to review.", true],
  ]],
];

export function staffSections(roles, walletSimulation) {
  const allowed = role => roles.includes("admin") || roles.includes(role);
  const entries = [];
  for (const [group, role, items] of sections) {
    if (!allowed(role)) continue;
    for (const [key, label, empty, needsWallet] of items)
      if (!needsWallet || walletSimulation) entries.push({ group, key, label, empty });
  }
  if (allowed("safety") || allowed("finance"))
    entries.push({ group: allowed("safety") ? "Trust & safety" : "Payments", key: "alerts",
      label: "Operational alerts", empty: "No unresolved alerts for your role." });
  return entries;
}

export function staffInterval(resource) {
  if (["analytics", "wallet-finance", "release-readiness"].includes(resource)) return 60000;
  if (["safety", "demo-guest-reports", "alerts"].includes(resource)) return 8000;
  return 30000;
}
