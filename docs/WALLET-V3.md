# Human Connection pricing and simulated wallet

## Audit and integration plan

The roadmap is tracked in [issue #1](https://github.com/GauravKudeshia/human-connection/issues/1). [PR #2](https://github.com/GauravKudeshia/human-connection/pull/2) and [PR #3](https://github.com/GauravKudeshia/human-connection/pull/3) were open drafts on December 1, 2026. GitHub reported PR #3 five commits ahead of its merge base, `82ddfd7b6597cf4fd83d7fc5045df1bb5df59a03`, the head of PR #2. The wallet branch starts at the verified PR #3 head `e9e61f2389c9933c561253a6dbe99de74d69877f`. A separate checkout preserves pending local changes in the existing development workspace.

The existing reservation stores a fixed checkout quote, while payment settlement, media attendance, review verification, scheduling, and reports read that record for different purposes. Changing the old price or payout constants would relabel historical obligations and affect provider settlement. The wallet adds an explicit quote model, a separate ledger and a simulation-only delivery path. The existing host selection, acceptance, eligibility, scheduling and safety rules govern new reservations. A metered quote records the approved rate and uses the 15/30-minute choices as availability windows. No wallet money crosses into Stripe, Paddle, Daily, or payout dispatch.

Apply additive migrations in the canonical order. Populate no opening balances. Existing quotes and entries retain their original terms. Enable `MARKETPLACE_WALLET_SIMULATION=true` only in isolated staging-mode data for local review. Closing the flag to new activity requires settling open simulator calls first. Leave hosted settings and both existing pull requests in place.

## Pricing, funding and availability

The `wallet-usd-v1` policy starts at $0.29 per minute. A server quote binds the price, 8,000 basis-point host share, format, experience, language and host availability for that conversation. Immediate and scheduled reservations keep the accepted price when a host changes rates. The existing 15- and 30-minute choices describe maximum availability windows. Customers can stop earlier and pay only for delivered simulated time. For scheduled starts, billing begins only after check-in and both paid participants connect. Existing historical quotes keep their original policy versions. The examples at $0.29 per minute are $1.45 for five minutes, $4.35 for 15, $8.70 for 30 and $17.40 for 60. The simulator's current reservations use the existing 15- or 30-minute windows.

Customers choose $5, $10, $20 or a custom simulated deposit from $5 to $200. $10 is the default recommendation. Every deposit has a separate confirmation for the exact amount. The server creates a funding intent and only its simulated confirmation makes money spendable. Failed and pending payments leave the balance unchanged. A request key can be retried for the same selection, and one intent can credit only once. Failed attempts can be retried with a new intent. The current $5–$200 range is a proposed simulator limit for a single deposit or refill. No automatic refill is enabled.

One customer wallet may authorize one active metered call. The remaining wallet balance is reserved for that call, including while waiting for the other participant. It is released when the call ends. The customer can authorize more simulated funds in the call. The service settles through the funding confirmation time before crediting a refill. A refill received after the affordable time expires credits the wallet without restarting the call. An active-call balance cannot also be used for a tip or unused-funds withdrawal.

## Billable time and reconciliation

The browser can signal simulated presence. The server decides elapsed time from its clock, the authenticated customer's and host's leases, current permissions, the quoted availability, and available funds. No searching, waiting, pre-connection or disconnected interval is billable. One party's explicit pause stops overlap immediately. Without a pause signal, that participant's presence lapses 15 seconds after its last accepted heartbeat. Reconnect within 45 seconds of the latest shared presence to resume eligible overlap. When the grace period expires, the session ends. Availability ending, a safety stop, certification changes and depleted funds can end it earlier. Hosted media delivery would need trusted provider participation and failure signals before this timing policy could be used for real money.

Use integer milliseconds and integer USD cents. For each update, the cumulative gross charge is `floor((rate_cents × billable_ms + 30_000) / 60_000)`. The update posts only the difference from the preceding rounded charge. Host compensation also uses the difference between cumulative allocations rounded half-up. Platform gross commission is the remainder, which keeps each journal event balanced. The metering ceiling is the last millisecond that does not round above the total authorized wallet funds. The on-call charge remains provisional until the session ends.

The journal is append-only. A funding entry records the wallet obligation and the illustrative processing expense. Usage debits the wallet and allocates eligible service receipts 80/20. A separately confirmed optional tip allocates 100% to the host and zero commission. Internal usage and wallet tips create no new card fee. A customer can select **No Tip**. With a $10 deposit and 20 delivered minutes at $0.29, the receipt shows $5.80 charged, $4.64 host compensation, $1.16 gross platform commission and $4.20 remaining. With the illustrative $0.59 processing expense, contribution after that expense is $0.57 before media, support, payout or other costs. [Fee assumptions and comparisons](WALLET-PROVIDER-GATES.md#illustrative-cost-model)

At the same rate an hour would cost $17.40, allocating $13.92 to the host and $3.48 in gross commission. A separately confirmed $20 from available wallet funds would bring modeled host compensation to $33.92. Gross commission stays $3.48. This example explains the arithmetic across an hour of delivered time. Current availability windows cap individual simulator bookings at 30 minutes.

## Refunds and closure

| Scenario | Simulated treatment |
| --- | --- |
| Unused balance | The customer can explicitly return an available amount. The call must be inactive so reserved funds cannot be withdrawn. There is no forfeiture or expiration. |
| Account closure | End the active call and close access using the existing privacy workflow. The journal returns the unused balance and preserves historical records. A later positive credit to a closed wallet receives a corresponding return entry. |
| No delivered overlap | No service charge accrues. The wallet releases its reservation. |
| Delivered service disrupted | Finance or an administrator with verified step-up can post a partial or complete service refund with a reason. It credits the wallet and reverses the corresponding host and commission allocation. |
| Tip adjustment | Finance or an administrator can reverse part or all of the tip principal separately. It changes the wallet and host tip payable, with zero commission impact. |
| Duplicate deposit or chargeback | A staff reversal references the original confirmed funding and preserves its entries. When the full amount cannot be reversed from unused funds, the simulator returns a manual-review state and prevents a negative balance. |

The simulator records obligations, deductions and adjustments. Customer returns and staff adjustments issue no funds to a card or bank. Host balances are modeled liabilities and there are no wallet payouts.

## Pricing tiers and review integrity

An approved host begins at Starter. Established requires 400 eligible reviews and administrator approval before $0.40 is offered. Elite requires 1,000 eligible reviews, at least 4.8 overall, and administrator approval before an eligible host can set a custom positive rate. A decision or rate adjustment records the actor, reason and effective history. Safety and integrity signals are available to reviewers before deciding. Suspensions, review exclusions and appeals have auditable decisions. A threshold by itself makes no rate change.

Eligibility starts with one paid, completed simulator booking and its verified customer-host ownership. Both Conversation Quality and Comfort & Respect contribute equally to one review. Elite uses the exact sum of the pair scores and exact review count, regardless of displayed rounding. Milestone qualification additionally requires five billable minutes by default, configured through `MARKETPLACE_WALLET_MINIMUM_REVIEW_MS`. Shorter delivered sessions can still receive feedback. A review linked to a reversed service charge cannot inflate a milestone. Rapid accumulation, repeated scores and short activity clusters are staff review signals. The simulator keeps these reviews and its pricing statistics distinct from legacy public rating evidence.

## Validation and remaining external work

Run `npm test`, `npm run lint`, `npm run build`, and `npm run db:marketplace:local` on an isolated checkout. The local D1 command applies the previous migrations followed by wallet, pricing tier and wallet guest migrations. For functional review, start with two authenticated local fixtures and approved simulated host eligibility. Compare the customer and staff summaries after a single $10 payment and two $5 payments. Then exercise wait, connect, disconnect, in-call refill, final settlement, no-tip, a separate confirmed tip, unused refunds, closure, and a staff reversal. Verify an independent host and unavailable wallet resources using unauthorized fixture roles. For guest review, confirm the two admission approvals, the original payer, no second billable session, and estimated participant time kept separate from provider costs.

| Scope | Status and boundaries |
| --- | --- |
| Wallet, metering, refunds and rate policies | Implemented for simulation. The financial, identity and scheduling rules are exercised with local fixtures. |
| Host progression and review moderation | Implemented with eligible-record checks, a staff decision workflow, appeals and an audit history. Test fixtures and simulated reviews must remain labeled. |
| Financial reporting | Deposits, consumed funds, obligations, allocations, tips, processing and refunds come from simulator data. Operating costs are scenarios. Guest occupancy estimates are bounded by the delivered time for each conversation. Request activity remains distinct from consented visitor measurements. An old pending intent is a proxy for abandonment. |
| Hosted evidence | Hosted sign-in, real media overlap, real payment approvals, fees and incident operations require a separately authorized rehearsal for the wallet build. |
| Real money, automatic refill and payouts | Disabled. Obtain the required provider confirmations and legal review before enabling any of these flows. [Provider and operational gates](WALLET-PROVIDER-GATES.md#provider-fit-and-approval) |

## Implementation and test evidence

| Area | Source |
| --- | --- |
| Server rate quotes, authorizations and billing | [Pricing](../lib/marketplace/pricing.mjs), [wallet service](../lib/marketplace/wallet.mjs), [HTTP integration](../lib/marketplace/http-handlers.mjs), [scheduling](../lib/marketplace/scheduling.mjs) |
| Ledger, rate history and simulated guest presence | [Wallet schema](../db/marketplace-wallet.sql), [pricing tiers](../db/marketplace-pricing-tiers.sql), [guest extension](../db/marketplace-wallet-guests.sql), [migration order](../db/marketplace-migrations.mjs) |
| Financial estimates, reviews and progression | [Fee assumptions](../lib/marketplace/wallet-fees.mjs), [review handling](../lib/marketplace/reviews.mjs), [tier applications and integrity](../lib/marketplace/pricing-tiers.mjs) |
| Review surfaces | [Wallet and conversation](../app/beta/beta-wallet.jsx), [host and staff controls](../app/beta/beta-wallet-admin.jsx), [booking and shared activities](../app/beta/beta-session.jsx) |
| Acceptance coverage | [Wallet invariants](../tests/marketplace-wallet.test.mjs), [authenticated HTTP flows](../tests/marketplace-wallet-http.test.mjs), [tiers](../tests/marketplace-pricing-tiers.test.mjs), [guest approvals](../tests/marketplace-guest-invitations.test.mjs), [fee estimates](../tests/marketplace-wallet-fees.test.mjs) |

All 293 tests in the main suite passed. The original demo HTTP test passed against the built Worker and a separate disposable local D1 database. ESLint, TypeScript, the Worker build and the static GitHub Pages build passed. Wrangler applied all 18 migrations to disposable D1 storage. SQLite reported healthy integrity and zero foreign-key violations. The three additive migrations reapplied successfully.

The isolated Chromium fixture exercised the actual customer, host and staff components with fictional API responses. It passed at 320, 390, 768 and 1440 pixels. Keyboard funding review, explicit confirmation, pending funds, rate consent, in-call top-ups, settlement, No Tip, host applications, staff approval, a partial refund and configurable fee comparison passed. No browser exception was observed. Specialist screen-reader and physical-device testing remain open, along with hosted Daily, provider approval, and real payment and payout operations. Pricing has no active A/B experiment.
