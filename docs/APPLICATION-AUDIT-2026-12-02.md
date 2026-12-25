# Application audit — December 2, 2026

> **December 3 update:** The authenticated simulated-wallet guarantee is implemented and deployed, and staging configuration has been checked remotely. The [staging refund release record](STAGING-REFUND-RELEASE-2026-12-03.md) documents 303 passing tests, browser verification, deployment evidence and the remaining live-payment/operational gaps. The findings below are the original December 2 snapshot.

## Verdict

**The public Stay a Sec demo works; the paid product is not ready to launch.** This follow-up found defects that the earlier release audit missed. It checks the published Pages experience, the current source, local builds/tests, and the available staging configuration. It does not establish that the protected Cloudflare deployment matches the source.

Public site: [Stay a Sec](https://gauravkudeshia.github.io/human-connection/). The GitHub Pages site is a fictional, free browser demo; the authenticated `/beta` marketplace is a separate application and deployment.

## Findings fixed in this audit

| Priority | Finding and reproduction | Change and verification |
| --- | --- | --- |
| P1 | Leaving the public demo early created an open refund review and removed any route to the seven-day guarantee. A previous review also blocked the guarantee for completed sessions. This conflicted with the refund draft's early-exit/service-failure provisions. | Ended, charged demo sessions can use the guarantee, including partial delivery and service failure. An existing open review is resolved in place; its original reason/history remains. A timely request remains eligible when processed after the deadline. Full charge and confirmed tip are reversed once. Browser-tested the early-exit path through a $0 net receipt; tests cover late requests, replay, duplicates and balanced journals. [Policy helper](../lib/demo-policy.mjs), [action](../lib/engine.mjs), [receipt](../app/components/receipt-panel.jsx), [tests](../tests/engine.test.mjs). |
| P1 | Demo footer and eligibility links were relative to the host. Those files exist in the Pages output but are not Worker routes or public assets. | Pages keeps relative links; the Worker build points to the published review pages. Receipt and host-application policy links use the same helper. Both builds pass. This fixes the source; the Worker is not redeployed. [Links](../lib/presentation.mjs), [eligibility](../app/components/booking-options.jsx). |
| P2 | The public booking flow showed fixed $10/$18 sample totals while pricing described only $0.29/minute. The implemented $0.40 established tier and custom elite rates were omitted. | Booking identifies the totals as fictional samples and links to the pricing preview. Pricing distinguishes the fixed demo from the metered staging model, explains all tiers, and derives displayed example amounts from the existing price constants. Historical receipts and simulation accounting are unchanged. [Pricing generator](../pages/build.mjs), [rate policy](../lib/marketplace/pricing.mjs). |
| P2 | The privacy draft explained local demo storage but omitted the network requests needed to load the public site and fonts. | Added the GitHub Pages hosting and Google Fonts disclosures, with primary sources. This does not turn the draft into an effective notice. [Privacy draft](legal-drafts/PRIVACY-POLICY-DRAFT.md). |

The guarantee date calculation also rejects invalid/out-of-range dates. Receipt eligibility uses the app's synchronized clock instead of independently using the browser clock. Checkout/help copy now explains the available demo guarantee.

## Open findings before paid launch

| Priority | Remaining gap | Evidence and work required |
| --- | --- | --- |
| P1 | **The actual marketplace does not implement the promised customer satisfaction guarantee.** | The legacy beta refund form requires a reason and staff review, and its request path requires a captured payment record. Simulated wallet session/tip corrections are finance/admin actions. Build a customer claim path for the approved funding model, preserve claim timestamps, refund the full session and confirmed tip, reconcile results and failures, and verify original-payment-method returns. A browser-demo reversal is not this implementation. [Beta form](../app/beta/beta-session.jsx), [request handler](../lib/marketplace/store.mjs), [wallet corrections](../lib/marketplace/wallet.mjs). |
| P1 | **No verified live payment, wallet funding, payout or provider refund system.** | Paddle acceptance/integration remains unresolved. The existing payment adapter is Stripe sandbox code and the configured wallet is simulated. Finalize provider acceptance and implement/test the approved charge, tip, refund, dispute, tax and host-payment lifecycle before taking money. [Provider boundary](../lib/marketplace/providers.mjs), [finance](../lib/marketplace/finance.mjs). |
| P1 | **Published policies remain drafts, not effective agreements.** | All five pages say “DRAFT — NOT EFFECTIVE.” Effective dates, jurisdiction-specific terms, actual retention periods, provider/processing details and operational privacy rights still need decisions and verification. Publishing these URLs does not complete those requirements. [Draft index](https://gauravkudeshia.github.io/human-connection/policies/), [privacy operations](PRIVACY-RETENTION-OPERATIONS.md). |
| P1 | **The deployed staging app has not been verified against this release.** | The public site and refund page returned HTTP 200. The staging `/beta` URL returned a Cloudflare Access redirect. After network access was available, Wrangler still reported an expired login that it could not refresh. No staging redeploy or hosted account/media/payment test was performed. Reauthenticate Wrangler, then compare deployed configuration and migrations and run independent customer/host/admin journeys. |
| P1 | **Operational readiness remains unproved.** | The local deployment configuration has one D1 binding, no R2 media binding, notifications disabled, no configured scheduled trigger, guest invitations off and wallet simulation on. These are observations of the local file, not verified live dashboard settings. Reconcile it with Cloudflare; verify media storage/access, migrations, alert delivery, staffed response, backup/restore and privacy operations. No safety or privacy control was enabled by this audit. |
| P2 | **Broader accessibility, devices and brand clearance remain open.** | The checks below cover one browser engine and selected mobile layouts. They are not a screen-reader, physical-device or full security assessment. Stay a Sec trademark/domain clearance is also unfinished; no domain was purchased. |

## Verification evidence

- 297 automated tests passed: 82 public-demo/transport/experience tests and 215 marketplace tests. No failures or skipped tests. The three added cases cover early exits/service failures, timely-versus-late refund requests, calendar boundaries and invalid states.
- ESLint passed for the changed app, Pages generator, helpers and tests. TypeScript passed with incremental state disabled.
- GitHub Pages generation and the Vinext/Worker framework build passed. The standalone Node runtime was used for the framework build.
- On the previously published site, reproduced: choose Make Me Laugh → Surprise Me → host acceptance → simulated checkout → room → leave early → receipt with an open review and no guarantee control.
- On the revised local build, repeated the same journey and claimed the guarantee. The receipt showed simulated refunded, the full base reversal, and $0 net. Tab continued within the dialog; Escape restored focus to “Receipt & refunds.”
- Checked a 390px-wide homepage and 320px-wide style selection, booking choices, receipt and pricing page. The checked booking/receipt/pricing documents had no horizontal page overflow. The three style cards included Surprise Me. No-match recovery retained Spanish and offered alternatives; switching to English allowed booking.
- Numeric age eligibility remains in policy pages; active app copy references eligibility without repeating the age number. No old public brand text was found in the active app source. The existing repository URL remains unchanged.
- Reviewed the public bundle, generated policy links and draft labels. `.openai`, secret values and ignored deployment configuration are excluded from the change set.

## Primary sources for the disclosure correction

[GitHub Pages data collection](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection) explains its security-related IP logging. [Google Fonts' privacy explanation](https://fonts.googleblog.com/2022/11/your-privacy-and-google-fonts.html) explains receipt of IP addresses to deliver fonts. The source-code font imports establish that this website uses the service. No legal clearance is claimed.
