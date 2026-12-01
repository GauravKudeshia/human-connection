"use client";

import React, { useState } from "react";
import { human, money, usdCents } from "./beta-api.mjs";
import { useResource } from "./beta-resource";
import { compareFundingPatterns, ILLUSTRATIVE_WALLET_FEE_POLICY } from "../../lib/marketplace/wallet-fees.mjs";

export function WalletHostEconomics() {
  return (
    <>
      <p>The simulated Starter rate is $0.29 per paid connected minute. The host receives 80% of conversation charges and 100% of optional tips. Human Connection receives 20% of conversation charges before expenses.</p>
      <p>Hosts can apply for the $0.40 Established rate after 400 eligible reviews. Elite applicants need 1,000 eligible reviews and an overall rating of at least 4.8 out of 5. Approved Elite hosts can set their rate.</p>
      <p className="beta-small">Pricing changes need approval at each milestone. Earnings depend on delivered time, demand and refunds. The simulator issues no payouts.</p>
    </>
  );
}

const milestones = { ESTABLISHED: 400, ELITE: 1000 };
const showRating = (rating) => rating == null ? "No eligible ratings yet" : `${Number(rating).toFixed(2)} / 5`;

export function HostPricing({ api, revision, run, busy }) {
  const { data, error, loading } = useResource(api, "host-pricing", null, revision);
  const [rate, setRate] = useState("");
  const cents = usdCents(rate);
  return (
    <section className="beta-card" aria-labelledby="beta-host-pricing">
      <h2 id="beta-host-pricing">Simulated pricing and progression</h2>
      {loading && <p role="status">Checking your pricing…</p>}
      {error && <p role="alert" className="beta-alert">{error}</p>}
      {data && (
        <>
          <dl className="beta-quote">
            <div><dt>Approved tier</dt><dd>{human(data.tier)}</dd></div>
            <div><dt>Approved rate</dt><dd>{money(data.rateCents)} per minute</dd></div>
            <div><dt>Eligible verified reviews</dt><dd>{data.reviews.eligibleReviews}</dd></div>
            <div><dt>Overall verified rating</dt><dd>{showRating(data.reviews.averageRating)}</dd></div>
            <div><dt>Conversation Quality</dt><dd>{showRating(data.reviews.averageConversationQuality)}</dd></div>
            <div><dt>Comfort &amp; Respect</dt><dd>{showRating(data.reviews.averageComfortRespect)}</dd></div>
          </dl>
          {data.minimumUsageMs > 0 && <p className="beta-small">The proposed pricing policy counts eligible reviews after at least {data.minimumUsageMs / 60000} billable minutes. Feedback and ratings on shorter simulated calls are tracked separately from pricing milestones.</p>}
          {Object.entries(data.milestones || milestones).filter(([tier]) => data.tier === "STARTER" || tier === "ELITE" && data.tier === "ESTABLISHED").map(([tier, target]) => (
            <div className="beta-wallet-flow" key={tier}>
              <h3>{human(tier)} pricing</h3>
              <p>{data.reviews.eligibleReviews} / {target} eligible reviews{tier === "ELITE" && " · Overall rating of at least 4.8 required"}</p>
              <progress aria-label={human(tier) + " review milestone"} value={Math.min(data.reviews.eligibleReviews, target)} max={target} />
              {data.eligibility[tier] && (
                <div>
                  <button type="button" disabled={busy || data.applications.some((application) => application.status === "PENDING")} className="beta-secondary" onClick={() =>
                    run("pricing-apply", { tier }, "Higher-rate application submitted for review.")
                  }>
                    Apply for {human(tier)} pricing
                  </button>
                </div>
              )}
            </div>
          ))}
          {data.tier === "ELITE" && (
            <form className="beta-wallet-flow" onSubmit={async (event) => {
              event.preventDefault();
              if (cents > 0 && await run("pricing-set-rate", { rateCents: cents }, "Rate saved for future quotes.")) setRate("");
            }}>
              <label>
                New per-minute rate in USD
                <input inputMode="decimal" value={rate} onChange={(event) => setRate(event.target.value)} required />
              </label>
              <p className="beta-small">Rate updates apply to future quotes. Existing accepted rates stay locked.</p>
              <button className="beta-primary" disabled={busy || !cents || cents === data.rateCents}>Save new simulated rate</button>
            </form>
          )}
          {data.applications.length > 0 && (
            <details>
              <summary>Pricing applications</summary>
              <ul>
                {data.applications.map((item) => (
                  <li key={item.id}>
                    {human(item.tier)} · {human(item.status)}{item.reason && ` · ${item.reason}`}
                    {item.status === "DENIED" && !data.appeals.some(({ subjectId }) => subjectId === item.id) && (
                      <AppealForm subjectId={item.id} kind="APPLICATION" run={run} busy={busy} />
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {data.history.length > 0 && (
            <details>
              <summary>Rate history</summary>
              <ul>
                {data.history.map((record) => (
                  <li key={record.id || `${record.tier}-${record.effectiveAt}`}>
                    {money(record.rateCents)} per minute · {human(record.tier)} · {new Date(record.effectiveAt).toLocaleString()}
                    {record.reason && ` · ${record.reason}`}
                    {record.action === "SUSPENDED" && data.history[0]?.id === record.id && !data.appeals.some(({ subjectId }) => subjectId === record.id) && (
                      <AppealForm subjectId={record.id} kind="SUSPENSION" run={run} busy={busy} />
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {data.exclusions.length > 0 && (
            <details>
              <summary>Reviews excluded from pricing milestones</summary>
              <ul>
                {data.exclusions.map((item) => (
                  <li key={item.id}>
                    {new Date(item.createdAt).toLocaleDateString()} · {item.reason}
                    {!data.appeals.some(({ subjectId }) => subjectId === item.id) && (
                      <AppealForm subjectId={item.id} kind="REVIEW" run={run} busy={busy} />
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {data.appeals.length > 0 && (
            <details>
              <summary>Pricing appeals</summary>
              <ul>
                {data.appeals.map((item) => (
                  <li key={item.id}>{human(item.kind)} · {human(item.status)}{item.decisionReason && ` · ${item.decisionReason}`}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

function AppealForm({ subjectId, kind, run, busy }) {
  const [reason, setReason] = useState("");
  return (
    <details>
      <summary>Appeal this decision</summary>
      <form className="beta-wallet-flow" onSubmit={async (event) => {
        event.preventDefault();
        if (reason.trim() && await run("pricing-appeal", { subjectId, kind, reason: reason.trim() }, "Pricing appeal submitted.")) setReason("");
      }}>
        <label>
          Why should this decision be reviewed?
          <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} required />
        </label>
        <button className="beta-secondary" disabled={busy || !reason.trim()}>Submit appeal</button>
      </form>
    </details>
  );
}

function StaffDecision({ decisions, run, busy }) {
  const [reason, setReason] = useState("");
  return (
    <div className="beta-wallet-flow">
      <label>
        Decision reason
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} required />
      </label>
      <div className="beta-actions">
        {decisions.map(([label, action, payload]) => (
          <button key={label} type="button" className="beta-secondary" disabled={busy || !reason.trim()} onClick={async () => {
            if (await run(action, { ...payload, reason: reason.trim() }, "Decision saved.")) setReason("");
          }}>{label}</button>
        ))}
      </div>
    </div>
  );
}

export function PricingApplication({ record, api, revision, run, busy }) {
  const [showIntegrity, setShowIntegrity] = useState(false);
  const { data: cases, error, loading } = useResource(api, showIntegrity ? "pricing-review-integrity" : null, record.hostId, revision, undefined, 0);
  return (
    <article className="beta-card">
      <h3>{record.hostName || "Host"} · {human(record.tier)}</h3>
      <p>{human(record.status)} · {record.eligibleReviews} eligible reviews · {showRating(record.averageRating)}</p>
      {record.reason && <p>{record.reason}</p>}
      {record.openSafetyReports > 0 && <p>{record.openSafetyReports} open safety {record.openSafetyReports === 1 ? "report" : "reports"}</p>}
      {record.flags?.length > 0 && (
        <div>
          <p>Signals for reviewer consideration</p>
          <ul>{record.flags.map((flag) => <li key={flag}>{flag}</li>)}</ul>
          <p className="beta-small">These signals require human review before a decision.</p>
        </div>
      )}
      {record.status === "PENDING" && (
        <StaffDecision decisions={[
          ["Approve tier", "pricing-decision", { applicationId: record.id, decision: "APPROVED" }],
          ["Deny tier", "pricing-decision", { applicationId: record.id, decision: "DENIED" }],
        ]} run={run} busy={busy} />
      )}
      {record.status === "APPROVED" && (
        <details>
          <summary>Review pricing privileges</summary>
          <StaffDecision decisions={[
            ["Suspend pricing privilege", "pricing-suspend", { hostId: record.hostId }],
          ]} run={run} busy={busy} />
        </details>
      )}
      <details onToggle={(event) => setShowIntegrity(event.currentTarget.open)}>
        <summary>Review eligible ratings and integrity signals</summary>
        {loading && <p role="status">Checking review integrity records…</p>}
        {error && <p role="alert">{error}</p>}
        {cases?.length === 0 && <p>No review integrity cases found.</p>}
        {cases?.map((item) => (
          <div className="beta-wallet-flow" key={item.bookingId}>
            <h4>Simulated session {item.bookingId}</h4>
            <p>{Math.floor(item.usageMs / 1000)} billable seconds · {item.rating ?? "—"} quality · {item.comfortRating ?? "—"} comfort</p>
            {item.flags.length > 0 && <ul>{item.flags.map((flag) => <li key={flag}>{flag}</li>)}</ul>}
            <StaffDecision decisions={[
              item.decision === "EXCLUDE"
                ? ["Restore milestone eligibility", "pricing-integrity", { bookingId: item.bookingId, decision: "RESTORE" }]
                : ["Exclude from milestones", "pricing-integrity", { bookingId: item.bookingId, decision: "EXCLUDE" }],
            ]} run={run} busy={busy} />
          </div>
        ))}
      </details>
    </article>
  );
}

export function PricingAppeal({ record, run, busy }) {
  return (
    <article className="beta-card">
      <h3>{human(record.kind)} appeal</h3>
      <p>{human(record.status)}</p>
      <p>{record.reason}</p>
      {record.decisionReason && <p>{record.decisionReason}</p>}
      {record.status === "PENDING" && (
        <StaffDecision decisions={[
          ["Approve appeal", "pricing-appeal-decision", { appealId: record.id, decision: "APPROVED" }],
          ["Deny appeal", "pricing-appeal-decision", { appealId: record.id, decision: "DENIED" }],
        ]} run={run} busy={busy} />
      )}
    </article>
  );
}

const totalFields = [
  ["depositsCents", "Wallet deposits"],
  ["consumedCents", "Wallet funds spent"],
  ["outstandingCents", "Outstanding customer balances"],
  ["reservedCents", "Reserved funds"],
  ["conversationCents", "Conversation revenue"],
  ["hostCents", "Host conversation compensation"],
  ["platformCents", "Platform gross commission"],
  ["tipsCents", "Host tip principal"],
  ["feesCents", "Processing expenses"],
  ["payoutCents", "Payout expenses"],
  ["mediaCents", "Video infrastructure expenses"],
  ["supportCents", "Support expenses"],
  ["otherOperatingCents", "Other operating expenses"],
  ["refundsCents", "Refunds and adjustments"],
  ["walletReturnsCents", "Unused balance returns"],
  ["serviceCreditsCents", "Conversation refunds"],
  ["tipCreditsCents", "Tip refunds"],
  ["fundingReversalsCents", "Funding reversals"],
  ["contributionCents", "Contribution after variable costs"],
];
const activityFields = [
  ["attempts", "Funding attempts"],
  ["pending", "Pending funding"],
  ["stalePending", "Pending longer than 30 minutes"],
  ["failed", "Failed funding"],
  ["confirmedTopups", "Confirmed in-call top-ups"],
  ["lowBalanceTopups", "Confirmed low-balance top-ups"],
];
const deliveryFields = [
  ["started", "Conversations started"],
  ["ended", "Conversations ended"],
  ["delivered", "Conversations with billable delivery"],
  ["returningCustomers", "Returning simulated customers"],
  ["tipsSelected", "Simulated tips"],
  ["tipDeclines", "No Tip selections"],
];

export function WalletFinance({ data, run, busy }) {
  const {
    totals, fundingByOption, fundingPatterns, fundingActivity, delivery,
    mediaEstimate, funnel, averageDepositCents, contributionAfterProcessingCents,
  } = data;
  if (!totals) return null;
  const totalRows = totalFields.filter(([key]) => Number.isSafeInteger(totals[key]));
  const optionRows = Array.isArray(fundingByOption) ? fundingByOption : Object.entries(fundingByOption || {}).map(([option, count]) => ({ option, count }));
  return (
    <>
      <section className="beta-card">
        <h2>Simulated wallet accounting</h2>
        <p>Deposited funds remain customer balances until spent or refunded. Platform gross commission reflects delivered conversations before expenses.</p>
        <dl className="beta-quote">
          {totalRows.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{money(totals[key])}</dd></div>)}
          <div><dt>Deposit transactions</dt><dd>{totals.depositCount}</dd></div>
          <div><dt>Average deposit</dt><dd>{totals.depositCount ? money(averageDepositCents ?? Math.round(totals.depositsCents / totals.depositCount)) : "No deposits yet"}</dd></div>
          {Number.isSafeInteger(contributionAfterProcessingCents) && <div><dt>Contribution after processing only</dt><dd>{money(contributionAfterProcessingCents)}</dd></div>}
        </dl>
      </section>
      {(fundingActivity || delivery || funnel?.length > 0) && (
        <section className="beta-card">
          <h2>Simulated activity</h2>
          <p>These counts come from the simulator. Each recorded event can occur more than once per customer.</p>
          <dl className="beta-quote">
            {fundingActivity && activityFields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{fundingActivity[key]}</dd></div>)}
            {delivery && deliveryFields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{delivery[key]}</dd></div>)}
            {delivery && <div><dt>Delivered billable time</dt><dd>{Math.floor(delivery.deliveredMs / 1000)} seconds</dd></div>}
            {funnel?.map(({ name, count }) => <div key={name}><dt>{human(name.replace(/^wallet_/, ""))} events</dt><dd>{count}</dd></div>)}
          </dl>
        </section>
      )}
      {mediaEstimate && (
        <section className="beta-card">
          <h2>Media cost model</h2>
          <p>Simulated occupancy estimates the added cost of a guest. The simulator sends no audio or video.</p>
          <dl className="beta-quote">
            <div><dt>Two-participant time</dt><dd>{Math.floor(mediaEstimate.twoParticipantMs / 1000)} seconds</dd></div>
            <div><dt>Three-participant time</dt><dd>{Math.floor(mediaEstimate.threeParticipantMs / 1000)} seconds</dd></div>
            <div><dt>Modeled media cost</dt><dd>{money(mediaEstimate.modeledCostCents)}</dd></div>
            <div><dt>Actual media cost</dt><dd>{money(mediaEstimate.actualCostCents)}</dd></div>
          </dl>
        </section>
      )}
      {optionRows.length > 0 && (
        <section className="beta-card">
          <h2>Funding choices</h2>
          <dl className="beta-quote">
            {optionRows.map(({ option, count }) => (
              <div key={option}>
                <dt>{/^\d+$/.test(option) ? money(Number(option) * 100) : human(option)}</dt>
                <dd>{count}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {fundingPatterns?.length > 0 && (
        <section className="beta-card">
          <h2>Estimated processing by funding pattern</h2>
          <p>Estimates apply configured assumptions to deposits. They do not represent provider quotes or transaction fees on internal wallet spending.</p>
          <FundingPatternList patterns={fundingPatterns} />
          <CustomFundingComparison />
        </section>
      )}
      <WalletCorrection run={run} busy={busy} />
    </>
  );
}

function FundingPatternList({ patterns }) {
  return (
    <ul className="beta-wallet-history">
      {patterns.map((pattern) => (
        <li key={pattern.label}>
          <span>{pattern.label}</span>
          <span>{money(pattern.grossFundingCents)} deposited</span>
          <strong>{money(pattern.processingExpenseCents)} processing</strong>
        </li>
      ))}
    </ul>
  );
}

function CustomFundingComparison() {
  const [draft, setDraft] = useState({
    percentage: String(ILLUSTRATIVE_WALLET_FEE_POLICY.processorBasisPoints / 100),
    fixed: (ILLUSTRATIVE_WALLET_FEE_POLICY.processorFixedCents / 100).toFixed(2),
    deposits: "5, 5",
  });
  const [comparison, setComparison] = useState([]);
  const [error, setError] = useState("");
  function bind(field) {
    return { value: draft[field], onChange: (event) => setDraft({ ...draft, [field]: event.target.value }) };
  }
  function compare(event) {
    event.preventDefault();
    setError("");
    setComparison([]);
    const processorBasisPoints = usdCents(draft.percentage);
    const processorFixedCents = usdCents(draft.fixed);
    const depositsCents = draft.deposits.split(",").map(usdCents);
    const total = depositsCents.reduce((sum, cents) => sum + (cents ?? 0), 0);
    if (processorBasisPoints === null || processorBasisPoints > 10000 || processorFixedCents === null || depositsCents.length > 20 || depositsCents.some((cents) => !cents) || !Number.isSafeInteger(total)) {
      setError("Enter a percentage from 0 to 100, a fixed fee, and one to 20 positive USD amounts.");
      return;
    }
    try {
      setComparison(compareFundingPatterns([
        { label: "Separate deposits", depositsCents },
        { label: "One deposit", depositsCents: [total] },
      ], { processorBasisPoints, processorFixedCents }));
    } catch (issue) {
      setError(issue.message);
    }
  }
  return (
    <details>
      <summary>Compare a custom funding pattern</summary>
      <form className="beta-wallet-flow" onSubmit={compare}>
        <div className="beta-form-grid">
          <label>Processing percentage<input inputMode="decimal" required {...bind("percentage")} /></label>
          <label>Fixed fee per deposit in USD<input inputMode="decimal" required {...bind("fixed")} /></label>
          <label>Deposits in USD, separated by commas<input maxLength={160} required {...bind("deposits")} /></label>
        </div>
        <button className="beta-secondary">Compare estimates</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {comparison.length > 0 && <div role="status"><FundingPatternList patterns={comparison} /></div>}
    </details>
  );
}

const corrections = {
  "wallet-service-refund": { label: "Conversation refund", kind: "refund" },
  "wallet-tip-refund": { label: "Tip refund", kind: "refund" },
  "wallet-funding-reversal": { label: "Funding reversal", kind: "reversal" },
};
const newCorrection = { action: "wallet-service-refund", reference: "", amount: "", reason: "" };
function WalletCorrection({ run, busy }) {
  const [draft, setDraft] = useState(newCorrection);
  const [confirm, setConfirm] = useState(false);
  const cents = usdCents(draft.amount);
  const { label, kind } = corrections[draft.action];
  const reversal = kind === "reversal";
  const valid = draft.reference.trim() && (reversal || cents > 0) && draft.reason.trim().length >= 10;
  function bind(field) {
    return { value: draft[field], onChange: (event) => setDraft({ ...draft, [field]: event.target.value }) };
  }
  async function addRefund(event) {
    event.preventDefault();
    if (!valid) return;
    if (!confirm) {
      setConfirm(true);
      return;
    }
    const reference = draft.reference.trim();
    if (await run(draft.action, {
      ...(reversal ? { fundingId: reference } : { bookingId: reference, cents }),
      reason: draft.reason.trim(),
    }, "Simulated wallet correction recorded.")) {
      setDraft(newCorrection);
      setConfirm(false);
    }
  }
  return (
    <section className="beta-card">
      <h2>Simulated wallet corrections</h2>
      <p>After review, return a conversation charge or tip to the same wallet, or reverse a funding transaction. The ledger preserves the original amounts and records any appropriate adjustments.</p>
      <form className="beta-wallet-flow" onSubmit={addRefund}>
        <fieldset disabled={confirm || busy}>
          <legend>Correction details</legend>
          <label>
            Correction
            <select {...bind("action")}>
              {Object.entries(corrections).map(([action, value]) => <option key={action} value={action}>{value.label}</option>)}
            </select>
          </label>
          <label>{reversal ? "Funding transaction reference" : "Ended booking reference"}<input maxLength={128} required {...bind("reference")} /></label>
          {!reversal && <label>Refund amount in USD<input inputMode="decimal" required {...bind("amount")} /></label>}
          <label>Review reason<textarea minLength={10} maxLength={500} required {...bind("reason")} /></label>
        </fieldset>
        {confirm && <p role="status">{reversal ? "Reverse this simulated funding transaction?" : `Return exactly ${money(cents)} to the customer’s simulated wallet?`}</p>}
        <div className="beta-actions">
          <button className="beta-primary" disabled={busy || !valid}>{confirm ? `Confirm ${label.toLowerCase()}` : `Review ${label.toLowerCase()}`}</button>
          {confirm && <button type="button" className="beta-secondary" disabled={busy} onClick={() => setConfirm(false)}>Change correction details</button>}
        </div>
      </form>
    </section>
  );
}
