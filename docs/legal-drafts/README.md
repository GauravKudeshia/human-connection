# Stay a Sec — legal and policy drafts

**Status: public review drafts, prepared December 1, 2026. Not effective, not legal advice, and not ready to use as live terms or submit for payment-provider verification.** These drafts describe the product and the product owner’s stated refund choice; they do not establish that a payment provider has approved the business.

## Drafts

Operator details supplied by the owner: **InsightBridge Ventures LLC**, **6545 Market Ave. North, STE 100, Canton, OH 44721, USA**, **admin@insightbridge.app**, **234-282-9936**. The current [public preview](https://gauravkudeshia.github.io/human-connection/) remains on GitHub Pages; a final customer-facing domain and policy effective dates remain open.

- [Terms of Service](TERMS-OF-SERVICE-DRAFT.md)
- [Privacy Policy](PRIVACY-POLICY-DRAFT.md)
- [Refund and Cancellation Policy](REFUND-POLICY-DRAFT.md)
- [Community and Safety Standards](COMMUNITY-SAFETY-DRAFT.md)
- [Host Participation Terms](HOST-PARTICIPATION-DRAFT.md)

The five files are original drafts informed by the product code and the public sources below. They do not copy competitor language. Paddle requires a live site to make its Terms, Refund Policy, Privacy Policy, product description, pricing, features, and operator identity easy to find. Its current published Acceptable Use Policy says Paddle is not a fit when a company's primary offering is human services, and lists human services unrelated to software, third-party marketplaces, payment services, and stored value among prohibited categories. Stay a Sec's proposed paid, live conversations with hosts and prepaid wallet may fall within those categories. **Do not describe or reclassify the product to get around this restriction. Obtain written Paddle approval for the exact service, wallet/funding flow, host compensation, tips, and refunds before building Paddle checkout or submitting the site.** The public policy pages alone cannot resolve this eligibility issue.

## Research and what was adapted

| Source | What it helped assess | How this draft differs |
| --- | --- | --- |
| [Paddle Domain Review](https://www.paddle.com/help/start/account-verification/what-is-domain-verification) | Requires clear service description, pricing, deliverables, linked terms/privacy/refunds, operator identity, HTTPS, and a directly related domain. | This is a readiness reference, not proof that Paddle will approve Stay a Sec. |
| [Paddle Acceptable Use Policy](https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle) | Current policy fit risk for a primary human service, a marketplace involving third-party hosts, and the planned wallet/stored-value model. | No wording change can make an ineligible business eligible. Written approval is a launch gate. |
| [Paddle Go-live checklist](https://developer.paddle.com/build/go-live-checklist/) | Calls for publicly accessible terms, privacy and refund pages, matching prices, and a homepage contact route. | The public Pages copies are visibly marked as review drafts. They are not effective policies or a Paddle integration. |
| [Intro Terms](https://intro.co/terms) and [Intro Privacy Policy](https://intro.co/policy) | A live expert-call marketplace separates platform rules, host/customer conduct, transactions, and user rights. | Intro's published terms/privacy are dated 2022/2020. They are structural examples only. Intro says it records calls; Stay a Sec's proposed policy expressly says it does not routinely record conversations. |
| [Preply Refund and Payment Policy](https://termsofuse.preply.com/terms_of_use/en_RefundPolicy.pdf), [Subscription Terms](https://termsofuse.preply.com/terms_of_use/en_SubscriptionServicesTerms.pdf), and [lesson issue workflow](https://help.preply.com/en/articles/4182862-how-to-report-an-issue-with-a-lesson) | Separate the service charge, platform process, failed delivery, cancellations, and reporting paths clearly. | Preply's lesson-specific rules do not satisfy the product owner's broader promise. Stay a Sec's draft gives a guaranteed, no-proof-needed dissatisfaction refund within seven calendar days. |
| [Daily Privacy Policy](https://www.daily.co/legal/privacy/) and [Daily security information](https://www.daily.co/products/security-at-daily/) | A video provider may process participant/account and call-service metadata; recording is a separate feature and configuration. | The intended Stay a Sec rule is no routine recording or conversation transcription. Verify provider settings before making this an effective promise. |
| [Cloudflare Privacy Policy](https://www.cloudflare.com/privacypolicy/) | Hosting providers can process operational data and global transfers in their own roles. | Stay a Sec must identify the actual processors, region, contractual terms, and transfer safeguards it uses before publication. |

## Facts checked against this checkout

- The experience is described as platonic entertainment and short, human-hosted conversations: humorous stories, casual listening, trivia and games. It is not dating, therapy, medical care, or crisis support.
- The public static preview keeps fictional demo state in the browser tab's `sessionStorage`; its transport comment says business data does not go over the network. It is not the authenticated marketplace.
- The separate beta uses OIDC identity, a pseudonymous provider subject and display name, an encrypted HTTP-only session cookie, a Cloudflare D1 data model, private R2 media when configured, and Daily for call delivery when enabled. Host introductions may include profile video, captions, and submitted text. A session is not routinely recorded by the product design.
- The beta has an explicit-consent, pseudonymous visitor-measurement design: the visitor token expires after 24 hours and the measurement records are removed after 31 days. It is distinct from account-linked marketplace analytics. Confirm the user-facing consent and withdrawal experience before enabling it publicly.
- Paddle has been proposed as the processor, but this checkout contains no Paddle integration or Paddle secrets. `.env.example` has Stripe **sandbox** placeholders and Daily test settings only. The wallet is a simulation; it does not charge a card, return money to a payment method, or pay a host. Public, staging, and production environments must be checked separately before any public claim is made.
- Privacy erasure is deliberately disabled until an approved retention policy exists. The product's internal [privacy operations note](../PRIVACY-RETENTION-OPERATIONS.md) expressly says legal retention periods have not been approved. Do not invent retention periods in the public notice.
- The current demo gives completed sessions a **simulated seven-calendar-day refund** without requiring a reason; service failures still use a simulated review flow. The demo does not implement the provider-backed refund promise in the draft. Do not publish the guarantee as effective until customer requests can be made and all eligible charges (including any session-linked tip under this draft) can be returned to the original funding source or transparently handled for wallet-funded sessions.
- The owner selected **18+** for customers and hosts. The current app and host identity adapter use an 18+ threshold. Customer eligibility is still self-attested; the production age-assurance method and its privacy/exception process are not configured. Do not claim verified customer age until that process is selected and tested.

## Decisions and facts needed before these drafts can become effective

1. Operator identity, address, email, and phone have been supplied and inserted. Add the real customer-facing domain and effective dates after review; complete remaining bracketed legal and process decisions.
2. Keep the 18+ threshold consistent in customer and host flows. A customer checkbox alone does not verify age. Select an age-assurance approach for any live service, define its data-minimization and exception/report process, and re-review the threshold for each market served.
3. Have qualified counsel review the operator's jurisdiction, countries served, governing law/venue, mandatory consumer rights, privacy-law notices/rights, host classification, tax, accessibility, and limits of liability. These are not filled in by assuming New York law or by copying another platform.
4. Obtain written approval from the selected payment provider for the exact offer and flow. Resolve whether customers pay per session or fund a wallet, who holds any unused balance, whether hosts are third-party sellers, how host payouts and tips work, and where refunds go. Paddle's published AUP presents a material eligibility conflict for this product.
5. Confirm all live prices and metering, deposit minimums, wallet return/cash-out rules, fee treatment, optional-tip refund treatment, refund timing, cancellation/no-show rules, tax treatment, and payout schedule. This draft proposes that dissatisfaction refunds include all charges associated with that session, including an optional tip.
6. Approve data categories, subprocessor list and roles, hosting/data regions, cookie/analytics controls, account/contact-data fields, retention periods for identity, account, safety, finance, audit, media and telemetry data, and provider-side deletion processes. The current code has no approved retention schedule.
7. Name who monitors safety reports, publish actual support hours and response expectations, and establish emergency escalation and host suspension/appeal procedures. Do not imply staffed or 24/7 support without coverage.
8. Implement and reconcile the interface: public pages linked from the footer and checkout, accessible refund request flow, privacy-request flow for applicable rights, clear metering/price confirmation, complaint and safety controls, and consent/version records.
9. Use a real customer-facing pricing page, a working contact channel, HTTPS, and a brand/legal operator reference. A GitHub repository URL is not a substitute for a clear customer storefront and policy navigation.

## Refund promise captured in this draft

The owner selected a **guaranteed** dissatisfaction refund with a **seven-calendar-day request window**. To give that promise a clear, customer-first meaning, the draft covers all amounts charged for the particular session, including its optional tip; it does not automatically refund unrelated sessions. It proposes submitting a valid refund to the provider within five business days, while explaining that the card issuer or bank controls when the credit appears. The seven-day deadline is the owner's stated decision. The five-business-day processing target and inclusion of tips are draft implementation details that must be confirmed before publication.

This refund promise has not been implemented for real payments. The wallet simulator's ledger and admin corrections are not card refunds.
