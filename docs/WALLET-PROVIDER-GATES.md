# Wallet costs and live payment requirements

Reviewed December 1, 2026. The prototype uses simulated USD. Funding creates a customer balance obligation in the simulator. Delivered conversation usage creates host compensation and gross platform commission. Optional tips are recorded separately and go entirely to the host. Spending an existing wallet balance does not incur a new card processing fee. Any processing fee belongs to the external funding or separately authorized payment that incurred it.

## Illustrative cost model

The default scenario uses 2.9% plus $0.30 per successful external payment, rounded half-up to the nearest cent per transaction. Stripe publishes this as standard U.S. domestic card pricing. Eligibility, the contract, payment method, geography, currency conversion, refunds, disputes and Connect configuration can change the applicable costs. Connect's published platform-handled pricing currently adds $2 per monthly active paid-out account and 0.25% plus $0.25 per payout. The platform should model these costs separately. [Stripe U.S. pricing](https://stripe.com/us/pricing) · [Stripe Connect pricing](https://stripe.com/connect/pricing)

| Funding pattern | Customer funding | Processing expense |
| --- | ---: | ---: |
| One $10 deposit | $10.00 | $0.59 |
| Two $5 deposits | $10.00 | $0.90 |
| One $20 deposit | $20.00 | $0.88 |
| Four $5 deposits | $20.00 | $1.80 |

Two $5 deposits cost $0.31 more than one $10 deposit. Four $5 deposits cost $0.92 more than one $20 deposit. Customers receive the full confirmed deposit amount in either case. Larger deposits do not earn a discount.

A $10 deposit followed by 20 billable minutes at $0.29 per minute leaves $4.20 in unused funds. The $5.80 charge allocates $4.64 to the host and $1.16 in gross commission to Human Connection. Gross commission less the $0.59 processing estimate leaves $0.57 before media, payouts, support, refunds, fraud exposure and acquisition. An hour at the Starter rate costs $17.40, allocates $13.92 to the host and $3.48 in gross commission to the platform. A separately confirmed $20 tip would raise host compensation to $33.92 with the same commission. If the $20 tip is funded by a separate card payment, the illustrative $0.88 processing cost is a platform expense.

The fee model takes configurable percentages, fixed charges, rounding and currency minor-unit rules. It supports scenario estimates for payout and marketplace expenses, refund and dispute fees, two or three media participants, support, fraud loss and acquisition. For a future approved provider, match the balance transaction to the funding record and currency before recording actual fees. Reconcile differences through explicit adjustment entries and keep the original estimate for audit. The fees API is a future input to the ledger, and the simulator makes no provider calls. [Stripe balance transactions](https://docs.stripe.com/api/balance_transactions/object)

## Provider fit and approval

| Provider | Verified capabilities and constraints | Before a live implementation |
| --- | --- | --- |
| Paddle | Paddle says its service is built for software companies and says a primary offering of human services unrelated to software is not a good fit. Its AUP separately prohibits marketplaces that let non-Paddle sellers sell to customers, payment services and stored value. Human Connection's paid host conversations and proposed wallet/tips appear to intersect those restrictions. Checkout pricing does not establish approval for this service or funds flow. | Treat Paddle as unapproved unless Paddle gives written approval for the exact service, seller model and funds flow. If it declines, select a provider that approves the marketplace model and redesign stored-value funding if required. [Paddle acceptable use](https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle) · [Paddle agreement](https://www.paddle.com/legal/terms) |
| Stripe | Connect documents marketplace charges and transfers as a product capability. Stripe lists stored value, prepaid products and third-party payment facilitation as restricted. Seller-maintained credits may be limited. Its rules also prohibit peer-to-peer money transmission. These capabilities and restrictions do not establish approval for this business. | Obtain written approval for paid platonic conversations, the prepaid balance, the responsible seller or issuer, hosts as connected accounts, service-linked tips, refunds and closure, and supported provider regions and payout routes. Confirm the specific Connect configuration, currencies and countries. [Stripe business restrictions](https://stripe.com/legal/restricted-businesses) · [Stripe charges and transfers](https://docs.stripe.com/connect/separate-charges-and-transfers) · [Stripe cross-border payouts](https://docs.stripe.com/connect/connect-cross-border-payouts) |

Future tipping has two possible approval paths. A wallet tip requires separately confirmed permission to debit eligible stored funds for a tip attached to the completed service. A card tip requires its own explicit authorization and confirmed provider payment before crediting the host. Duplicate confirmations must be harmless in both paths. The host receives the agreed tip principal and provider costs post separately.

## Live activation checklist

- Establish who holds customer funds and which entities accept them. Review federal and state stored-value, money-transmission, unclaimed-property, return and safeguarding obligations for each market. FinCEN's closed-loop guidance has defined conditions that cannot be assumed to apply to a marketplace with independent hosts. Regulation E analysis also depends on how the wallet operates and is marketed. [FinCEN prepaid access guidance](https://www.fincen.gov/resources/statutes-regulations/guidance/frequently-asked-questions-regarding-prepaid-access/) · [CFPB prepaid resources](https://www.consumerfinance.gov/compliance/compliance-resources/consumer-cards-resources/prepaid-cards/) · [CFPB Regulation E § 1005.20](https://www.consumerfinance.gov/rules-policy/regulations/1005/20/)
- Approve customer disclosures, unused-funds refunds, account closure, tax and reporting treatment, host identity verification and payout eligibility, payout timing, reserves and dispute recovery. The prototype grants no right to an actual payment or refund.
- Verify signed payment confirmations, idempotency, stale-event handling, payment and payout reconciliation, operating alerts and incident response. Validate private media participation, reconnection and deterministic billing cutoff under hosted conditions before charging for usage.
- Keep automatic refill disabled. A future implementation needs explicit opt-in, amount and threshold, a spending cap, clear notices, easy cancellation, provider approval and duplicate-charge protection.
