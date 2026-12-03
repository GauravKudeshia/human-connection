"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { human, money, usdCents } from "./beta-api.mjs";
import { useResource } from "./beta-resource";
import BetaInvite from "./beta-invite";
import { usageCharge } from "../../lib/marketplace/pricing.mjs";

const depositLabels = {
  500: "Try a conversation",
  1000: "Recommended",
  2000: "For longer conversations",
};
const entryLabels = {
  FUNDING: "Wallet funding",
  USAGE: "Conversation charge",
  TIP: "Host tip",
  SERVICE_REFUND: "Conversation refund",
  TIP_REFUND: "Tip refund",
  WALLET_REFUND: "Unused balance refund",
  FUNDING_REVERSAL: "Funding reversal",
};
const endings = {
  BALANCE_EXHAUSTED: "The wallet balance ran out. Adding funds now will not restart this session.",
  AVAILABILITY_ENDED: "The agreed host availability ended.",
  CONNECTION_EXPIRED: "The connection could not be restored in time.",
};
const options = [500, 1000, 2000];

function duration(ms) {
  const seconds = Math.max(0, Math.floor((ms || 0) / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} min ${seconds % 60} sec` : `${seconds} sec`;
}

function lowerThanBalance(wallet, cents) {
  return Number.isSafeInteger(cents) && cents > 0 && cents <= wallet.availableCents;
}

function FundingForm({ api, wallet, run, busy, inline = false }) {
  const groupName = useId();
  const [choice, setChoice] = useState(1000);
  const [custom, setCustom] = useState("");
  const [confirmation, setConfirmation] = useState(null);
  const [status, setStatus] = useState(null);
  const restoreFocus = useRef(false);
  const choices = wallet.funding?.options || options;
  const minimum = wallet.funding?.minimumCents ?? 500;
  const maximum = wallet.funding?.maximumCents ?? 20000;
  const cents = choice === "custom" ? usdCents(custom) : choice;
  const valid = Number.isSafeInteger(cents) && cents >= minimum && cents <= maximum;
  async function addFunds() {
    const result = await run("wallet-fund", {
      cents: confirmation,
      option: choice === "custom" ? "custom" : String(confirmation / 100),
    });
    if (result) {
      restoreFocus.current = true;
      setConfirmation(null);
      setStatus(result.status);
    }
  }

  if (confirmation !== null)
    return (
      <div className="beta-wallet-flow">
        <p tabIndex={-1} ref={(node) => {
          if (node && restoreFocus.current) {
            restoreFocus.current = false;
            node.focus();
          }
        }}>Add exactly <strong>{money(confirmation)} USD</strong> to your simulated wallet? No payment card or real money is used.</p>
        <div className="beta-actions">
          <button type="button" className="beta-primary" disabled={busy} onClick={addFunds}>
            Confirm {money(confirmation)} simulated funding
          </button>
          <button type="button" className="beta-secondary" disabled={busy} onClick={() => {
            restoreFocus.current = true;
            setConfirmation(null);
          }}>Choose a different amount</button>
        </div>
      </div>
    );

  return (
    <form className="beta-wallet-flow" onSubmit={(event) => {
      event.preventDefault();
      if (valid) {
        void api.act("track", { name: "funding_selected" }).catch(() => {});
        restoreFocus.current = true;
        setStatus(null);
        setConfirmation(cents);
      }
    }}>
      <fieldset disabled={busy}>
        <legend>{inline ? "Top up your simulated wallet" : "Add simulated funds"}</legend>
        <div className="beta-wallet-options">
          {choices.map((amount) => (
            <label key={amount} className="beta-wallet-option">
              <input type="radio" name={groupName} checked={choice === amount} onChange={() => setChoice(amount)} />
              <span><strong>{money(amount)}</strong> {depositLabels[amount] && <small>{depositLabels[amount]}</small>}</span>
            </label>
          ))}
          <label className="beta-wallet-option">
            <input type="radio" name={groupName} checked={choice === "custom"} onChange={() => setChoice("custom")} />
            <span>Custom amount</span>
          </label>
        </div>
        {choice === "custom" && (
          <label>
            Amount in USD, {money(minimum)} to {money(maximum)}
            <input inputMode="decimal" value={custom} onChange={(event) => setCustom(event.target.value)} required />
          </label>
        )}
        <button className="beta-primary" disabled={!valid} ref={(node) => {
          if (node && !node.disabled && restoreFocus.current) {
            restoreFocus.current = false;
            node.focus();
          }
        }}>Review {valid ? money(cents) : "funding amount"}</button>
      </fieldset>
      {status === "CONFIRMED" && <p className="beta-small" role="status">Simulated funds added.</p>}
      {status === "PENDING" && <p className="beta-small" role="status">The funding attempt is pending. Its funds are available after confirmation.</p>}
      {status === "FAILED" && <p className="beta-alert" role="alert">The simulated funding attempt failed. You can review an amount and try again.</p>}
    </form>
  );
}

export function WalletWorkspace({ api, run, busy, revision }) {
  const { data: wallet, error, loading } = useResource(api, "wallet", null, revision);
  const [refund, setRefund] = useState("");
  const [confirmRefund, setConfirmRefund] = useState(null);
  const [refundDone, setRefundDone] = useState(false);
  async function refundFunds() {
    if (!lowerThanBalance(wallet, confirmRefund)) return;
    const result = await run("wallet-close-refund", { cents: confirmRefund }, "Simulated funds returned.");
    if (result) {
      setRefund("");
      setConfirmRefund(null);
      setRefundDone(true);
    }
  }

  return (
    <section aria-labelledby="wallet-heading">
      <h1 id="wallet-heading">Simulated wallet</h1>
      <p>Try flexible, per-minute pricing with simulated funds. Unused funds remain in this wallet for future simulator conversations.</p>
      {error && <p role="alert" className="beta-alert">{error}</p>}
      {loading && <p role="status">Checking your wallet…</p>}
      {wallet && (
        <>
          <section className="beta-card">
            <h2>Your balance</h2>
            <dl className="beta-quote">
              <div><dt>Available</dt><dd>{money(wallet.availableCents)}</dd></div>
              <div><dt>Reserved for a conversation</dt><dd>{money(wallet.reservedCents)}</dd></div>
            </dl>
            <FundingForm api={api} wallet={wallet} run={run} busy={busy} />
          </section>
          <section className="beta-card">
            <h2>Transaction history</h2>
            {wallet.history.length === 0 ? <p>No wallet transactions yet.</p> : (
              <ul className="beta-wallet-history">
                {wallet.history.map((record) => (
                  <li key={record.id}>
                    <span>{entryLabels[record.kind] || human(record.kind)}</span>
                    <time dateTime={new Date(record.createdAt).toISOString()}>{new Date(record.createdAt).toLocaleString()}</time>
                    <strong>{record.walletDeltaCents > 0 ? "+" : record.walletDeltaCents < 0 ? "−" : ""}{money(Math.abs(record.walletDeltaCents ?? record.amountCents))}</strong>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="beta-card">
            <h2>Return unused funds</h2>
            <p>Return available simulated funds. This leaves your transaction history intact. If you plan to close your account, check the remaining balance and review closure under Account.</p>
            {confirmRefund === null ? (
              <form className="beta-wallet-flow" onSubmit={(event) => {
                event.preventDefault();
                if (lowerThanBalance(wallet, usdCents(refund))) {
                  setRefundDone(false);
                  setConfirmRefund(usdCents(refund));
                }
              }}>
                <label>
                  Amount to return in USD
                  <input inputMode="decimal" value={refund} onChange={(event) => setRefund(event.target.value)} required />
                </label>
                <button className="beta-secondary" disabled={busy || !lowerThanBalance(wallet, usdCents(refund))}>Review simulated refund</button>
              </form>
            ) : (
              <div className="beta-actions">
                <button type="button" className="beta-primary" disabled={busy || !lowerThanBalance(wallet, confirmRefund)} onClick={refundFunds}>
                  Confirm {money(confirmRefund)} simulated refund
                </button>
                <button type="button" className="beta-secondary" disabled={busy} onClick={() => setConfirmRefund(null)}>Cancel</button>
              </div>
            )}
            {refundDone && <p role="status">Simulated refund recorded.</p>}
          </section>
        </>
      )}
    </section>
  );
}

export function WalletAuthorization({ api, run, busy, revision, booking, quote }) {
  const { data: wallet, error, loading } = useResource(api, "wallet", null, revision);
  const rate = quote.rateCents;
  const minimum = Math.max(1, usageCharge(rate, 1000));
  const availableMs = wallet?.availableCents ? Math.floor(wallet.availableCents * 60000 / rate) : 0;
  return (
    <div className="beta-wallet-flow">
      <dl className="beta-quote">
        <div><dt>Agreed simulated rate</dt><dd>{money(rate)} per minute</dd></div>
        {wallet && <div><dt>Available wallet balance</dt><dd>{money(wallet.availableCents)}</dd></div>}
        {wallet && <div><dt>Approximate time your balance covers</dt><dd>{duration(availableMs)}</dd></div>}
        <div><dt>Maximum availability for this booking</dt><dd>{quote.duration ?? booking.duration} min</dd></div>
      </dl>
      <p>Billing starts when both simulated participants connect. End the conversation at any time. Your wallet is never automatically refilled.</p>
      {loading && <p role="status">Checking your balance…</p>}
      {error && <p role="alert" className="beta-alert">{error}</p>}
      {wallet && (
        <>
          <button type="button" className="beta-primary" disabled={busy || wallet.availableCents < minimum} onClick={() =>
            run("wallet-start", { bookingId: booking.id }, "Simulated wallet authorized. Join when you’re ready.")
          }>
            Approve {money(rate)} per minute and continue
          </button>
          {wallet.availableCents < minimum && (
            <p>{wallet.activeBookingId
              ? "End your existing simulated conversation before starting another."
              : `You need at least ${money(minimum - wallet.availableCents)} more in your simulated wallet to start.`}</p>
          )}
          <FundingForm api={api} wallet={wallet} busy={busy} run={run} />
        </>
      )}
    </div>
  );
}

export function WalletConversation({ api, run, busy, revision, booking, customer, terminal, onReport, guestInvitationsEnabled, renderActivity }) {
  const bookingId = booking.id;
  const { data: call, error, loading } = useResource(api, "wallet-call", bookingId, revision, undefined, terminal ? 0 : 3000);
  const [presenceIssue, setPresenceIssue] = useState("");
  const [presenceEnabled, setPresenceEnabled] = useState(false);
  const [fundingOpen, setFundingOpen] = useState(false);
  const heartbeat = useRef(null);
  const ended = call?.status === "ENDED" || terminal;
  const bothConnected = !ended && call?.status === "RUNNING" && call.connected && call.otherConnected;
  const { data: wallet } = useResource(api, customer ? "wallet" : null, null, revision, undefined, 0);

  useEffect(() => {
    if (!presenceEnabled || ended) return;
    let active = true;
    async function renew() {
      if (heartbeat.current) return;
      const pending = api.act("wallet-presence", { bookingId, connected: true });
      heartbeat.current = pending;
      try {
        await pending;
        if (active) setPresenceIssue("");
      } catch (issue) {
        if (active) setPresenceIssue(issue.message);
      } finally {
        heartbeat.current = null;
      }
    }
    const timer = setInterval(renew, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api, bookingId, presenceEnabled, ended]);

  async function changePresence(connected) {
    if (!connected) {
      setPresenceEnabled(false);
      await heartbeat.current?.catch(() => {});
    }
    const result = await run("wallet-presence", { bookingId, connected });
    if (connected && result) setPresenceEnabled(true);
  }

  if (terminal && !call && !loading && !error) return null;
  return (
    <section className="beta-card" aria-label={ended ? "Simulated conversation receipt" : "Simulated conversation"}>
      <h2>{ended ? "Simulated conversation receipt" : "Simulated conversation"}</h2>
      {!ended && <p>Presence controls simulate when each participant is connected. No audio or video is sent. Billing pauses whenever either participant is disconnected.</p>}
      {loading && <p role="status">Checking conversation status…</p>}
      {error && <p role="alert" className="beta-alert">{error}</p>}
      {presenceIssue && !ended && <p role="alert" className="beta-alert">{presenceIssue} Billing pauses if the connection cannot be verified.</p>}
      {call && (
        <>
          {ended ? (
            <p role="status">{endings[call.reason] || "The simulated conversation has ended."}</p>
          ) : (
            <p role="status">
              {call.otherConnected ? "The other participant is connected." : "Waiting for the other participant."}
              {call.connected && call.otherConnected ? " Both participants are connected." : " No new usage is charged until you are both connected."}
            </p>
          )}
          <dl className="beta-quote">
            <div><dt>Billable time</dt><dd>{duration(call.usageMs)}</dd></div>
            <div><dt>Locked rate</dt><dd>{money(call.rateCents)} per minute</dd></div>
            <div><dt>{ended ? "Final conversation charge" : "Provisional charge"}</dt><dd>{money(call.chargeCents)}</dd></div>
            {customer && ended && <div><dt>Remaining wallet funds</dt><dd>{money(call.availableCents)}</dd></div>}
            {customer && !ended && (
              <>
                <div><dt>Wallet balance reserved for this conversation</dt><dd>{money(call.reservedCents)}</dd></div>
                <div><dt>Estimated time remaining</dt><dd>{duration(call.remainingMs)}</dd></div>
              </>
            )}
            {ended && call.tipPrincipalCents > 0 && <div><dt>Original optional tip</dt><dd>{money(call.tipPrincipalCents)}</dd></div>}
            {ended && call.refundCents > 0 && <div><dt>Conversation refunded to wallet</dt><dd>{money(call.refundCents)}</dd></div>}
            {ended && call.tipRefundCents > 0 && <div><dt>Tip refunded to wallet</dt><dd>{money(call.tipRefundCents)}</dd></div>}
            {ended && <div><dt>Final simulated net</dt><dd>{money(call.chargeCents - call.refundCents + call.tipCents)}</dd></div>}
          </dl>
          {ended && <p className="beta-small">Quote policy {call.policyVersion} · Reference {bookingId}</p>}
          {ended && customer && call.guarantee?.deadlineAt && (
            <div className="beta-wallet-flow">
              <h3>Seven-day satisfaction refund</h3>
              {call.guarantee.claim ? (
                <p role="status">Your full remaining conversation charge and confirmed tip were returned to your simulated wallet. No real money moved.</p>
              ) : (
                <>
                  <p>Request by {new Date(call.guarantee.deadlineAt).toLocaleString("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })} UTC. No explanation or rating is required.</p>
                  {call.guarantee.eligible ? (
                    <>
                      <p>This returns {money(call.guarantee.refundableCents)} for this conversation and any confirmed tip to your simulated wallet. It does not issue a real card refund.</p>
                      <button type="button" className="beta-secondary" disabled={busy}
                        onClick={() => run("wallet-refund-guarantee", { bookingId }, "The conversation charge and tip were refunded to your simulated wallet.")}>
                        Request full simulated refund
                      </button>
                    </>
                  ) : call.guarantee.refundableCents === 0 ? (
                    <p>No simulated charge or tip remains to refund.</p>
                  ) : (
                    <p>The self-service window has ended. You can still <a href="mailto:admin@insightbridge.app">contact support</a> about a billing error or service problem.</p>
                  )}
                </>
              )}
            </div>
          )}
          {!ended && call.endsAt && <p className="beta-small">Agreed availability ends by {new Date(call.endsAt).toLocaleTimeString()}.</p>}
          {!ended && (
            <>
              <div className="beta-actions">
                <button type="button" className="beta-primary" disabled={busy} onClick={() => changePresence(!presenceEnabled && !call.connected)}>
                  {presenceEnabled || call.connected ? "Pause simulated connection" : "Connect in simulator"}
                </button>
                <button type="button" className="beta-secondary" onClick={() => run("wallet-end", { bookingId }, "Simulated conversation ended.")}>End conversation</button>
                <button type="button" className="beta-text" onClick={onReport}>Report a concern</button>
              </div>
              {customer && (
                <>
                  {call.lowBalance && <p role="status" className="beta-alert">The balance is running low. You can add simulated funds without leaving the conversation.</p>}
                  <button type="button" className="beta-secondary" aria-expanded={fundingOpen} onClick={() => setFundingOpen(!fundingOpen)}>
                    {fundingOpen ? "Hide funding options" : "Add funds"}
                  </button>
                  {fundingOpen && wallet && <FundingForm api={api} wallet={wallet} busy={busy} run={run} inline />}
                  {fundingOpen && !wallet && <p role="status">Checking funding options…</p>}
                </>
              )}
            </>
          )}
        </>
      )}
      {ended && call && customer && call.usageMs > 0 && call.chargeCents > call.refundCents && !call.guarantee?.claim && (
        <WalletTip api={api} wallet={wallet} call={call} bookingId={bookingId} run={run} busy={busy} />
      )}
      {bothConnected && guestInvitationsEnabled && (
        <BetaInvite api={api} run={run} busy={busy} booking={booking} customer={customer} revision={revision} />
      )}
      {bothConnected && renderActivity?.()}
    </section>
  );
}

function WalletTip({ api, wallet, call, bookingId, run, busy }) {
  const [draft, setDraft] = useState("");
  const [confirm, setConfirm] = useState(null);
  const [done, setDone] = useState(false);
  const [fundingOpen, setFundingOpen] = useState(false);
  const cents = usdCents(draft);
  const maximum = wallet?.funding?.maximumCents ?? 20000;
  const valid = Number.isSafeInteger(cents) && cents > 0 && cents <= maximum;
  async function submit(action, extra) {
    if (await run(action, { bookingId, ...extra }, action === "wallet-tip" ? "Simulated tip confirmed." : "Conversation left without a tip.")) setDone(true);
  }
  if (call.tipPrincipalCents > 0 || call.tipDeclined || done) return null;
  const available = wallet?.availableCents ?? call.availableCents;
  return (
    <div className="beta-wallet-flow">
      <h3>An optional thank you</h3>
      <p>The host receives all of the simulated tip principal.</p>
      {confirm === null ? (
        <label>
          Tip in USD (up to {money(maximum)})
          <input value={draft} inputMode="decimal" onChange={(event) => setDraft(event.target.value)} />
        </label>
      ) : <p role="status">Send {money(confirm)} from your simulated wallet?</p>}
      <div className="beta-actions">
        {confirm === null ? (
          <button type="button" className="beta-secondary" disabled={busy || !valid || cents > available} onClick={() => setConfirm(cents)}>Review tip</button>
        ) : (
          <>
            <button type="button" className="beta-primary" disabled={busy || confirm > available} onClick={() => submit("wallet-tip", { cents: confirm })}>Confirm {money(confirm)} simulated tip</button>
            <button type="button" className="beta-secondary" disabled={busy} onClick={() => setConfirm(null)}>Change tip amount</button>
          </>
        )}
        <button type="button" className="beta-text" disabled={busy} onClick={() => submit("wallet-no-tip")}>No Tip</button>
      </div>
      {valid && cents > available && wallet && (
        <>
          <p>This tip exceeds your available balance.</p>
          <button type="button" className="beta-secondary" aria-expanded={fundingOpen} onClick={() => setFundingOpen(!fundingOpen)}>
            {fundingOpen ? "Hide funding options" : "Add funds voluntarily"}
          </button>
          {fundingOpen && <FundingForm api={api} wallet={wallet} run={run} busy={busy} />}
        </>
      )}
    </div>
  );
}

export function WalletClosureNotice({ api, revision, onWallet }) {
  const { data: wallet } = useResource(api, "wallet", null, revision);
  return (
    <div className="beta-card">
      <h2>Wallet funds and account closure</h2>
      <p>Account closure returns unused simulated funds automatically, including any pending credits that settle afterward. Your transaction history is preserved. No cash is returned.</p>
      {wallet && <p>Available balance {money(wallet.availableCents)} · Reserved for a conversation {money(wallet.reservedCents)}</p>}
      <button className="beta-secondary" type="button" onClick={onWallet}>Open simulated wallet</button>
    </div>
  );
}
