# Stay a Sec release audit — December 2, 2026

## Scope and release state

The public site at [GitHub Pages](https://gauravkudeshia.github.io/human-connection/) is an interactive **fictional demo**. It has no real checkout, host call, or provider-backed refund. The same source tree was merged into `main` after the checks below. The Cloudflare marketplace environment was **not redeployed** in this release; its Wrangler authentication had expired when checked. The public site and marketplace deployment must be treated as separate environments.

The name **Stay a Sec** is now the customer-facing name in the homepage, header, favicon, beta workspace source, receipts, metadata, README, and policy drafts. The existing GitHub repository and Pages URL keep the `human-connection` slug to preserve working links. No domain was purchased and trademark clearance remains open.

## Pass 1 — content, policy, and source consistency

- Reviewed the active app, Pages generator, policy sources, generated pages, and repository description. Removed customer-facing `Human Connection` references from the active surfaces while preserving existing internal identifiers and URLs.
- Kept the numerical **18+** rule inside the policy drafts. The homepage and staging eligibility copy refer visitors to the draft terms without repeating the age number.
- Published direct links to [pricing](https://gauravkudeshia.github.io/human-connection/pricing.html), [terms](https://gauravkudeshia.github.io/human-connection/policies/terms.html), [privacy](https://gauravkudeshia.github.io/human-connection/policies/privacy.html), [refunds](https://gauravkudeshia.github.io/human-connection/policies/refunds.html), [safety](https://gauravkudeshia.github.io/human-connection/policies/safety.html), and [host terms](https://gauravkudeshia.github.io/human-connection/policies/hosts.html). All five policies remain plainly marked **draft, not effective** and are excluded from search indexing. Pricing is marked as a proposed model, with no live checkout.
- Compared the refund draft to the demo. The original completed-session control required an explanation and staff review. Added a no-explanation, seven-calendar-day **simulated** full refund including a confirmed session tip. Service failures retain a separate review path. The real provider-backed flow remains unimplemented.
- Checked [Paddle's domain review requirements](https://www.paddle.com/help/start/account-verification/what-is-domain-verification), [go-live checklist](https://developer.paddle.com/build/go-live-checklist/), and [acceptable-use policy](https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle). Public draft pages alone do not meet the requirement for effective policies, and Paddle's restrictions may apply to human-hosted services, a third-party marketplace, and stored value. Written approval for the exact model is still needed.

## Pass 2 — behavior, build, links, and repository safety

- **294 automated tests passed** across the demo and marketplace modules. The new refund test checks full session and tip reversal at the UTC calendar deadline and rejects a late claim.
- ESLint and TypeScript passed. The GitHub Pages build and the separate Vinext/Worker build passed using the installed standalone Node binary. The ChatGPT app's bundled Node could not load the local Rolldown native module because of a macOS signature mismatch; this was an execution-environment issue, not a source build failure.
- Parsed every generated public HTML page and checked document titles, landmarks or app root, internal link targets, draft/noindex status, absence of the old brand, and absence of numerical age copy on the homepage. The generated homepage links directly to pricing, terms, privacy, and refunds.
- Verified that the published `main` tree equals the tested feature tree. No `.dev.vars` or local database was included in the release file list. Existing internal keys, repository slug, and policy version IDs were left intact to avoid breaking stored records and links.

## Pass 3 — live release and visual review

- GitHub's **pages build and deployment** completed successfully for the merged `main` release. The live homepage rendered the new wordmark, smile mark, laughing hero photo, three experience tiles, free-demo disclosure, operator contact, and direct policy links.
- Opened the live pricing, terms, and refund pages. Pricing clearly states that no paid service is available on Pages. Terms and refunds carry draft warnings, the operator details, the 18+ rule in policy text, and the seven-day proposed guarantee.
- The first live policy review found that operator, contact, and effective-date fields ran together. Updated the Markdown renderer, republished, and visually verified the fields on separate lines. The direct links continued to work.
- The browser's responsive viewport control was unavailable in this session, so this pass did not independently verify phone-size screenshots or a full screen-reader journey. Source CSS and automated behavior checks do not replace those device checks.

## Work still required for a paid launch

1. Obtain legal review and approve effective Terms, Privacy, Refund, Safety, and Host terms, including jurisdiction, retention, consumer rights, host status, tax, and wallet treatment. The public drafts must not be submitted as final terms.
2. Obtain written payment-provider acceptance for the exact host, wallet, tip, refund, and payout model. [Paddle's current policy](https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle) presents a material fit risk. Build and verify real charging, settlement, full refunds to the original funding route, and unused-balance returns only after provider approval.
3. Reauthenticate Wrangler and verify the existing Cloudflare staging configuration, D1/R2 migrations, Auth0 sign-in/roles, Daily callbacks and two-device media, backups, refund operations, host onboarding, staffed safety response, and accessibility on supported devices before any live marketplace release. [Daily says recording is disabled by default for REST-created rooms](https://www.daily.co/security/data-protection/), but this must still be checked in the deployed configuration.
4. Complete trademark clearance and decide whether to buy a matching domain. The existing GitHub Pages link works under the historical slug in the meantime.

This audit confirms the **public demo and review drafts** were published and checked three ways. It does not establish readiness for real paid sessions.
