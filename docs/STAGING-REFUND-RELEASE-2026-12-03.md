# Staging refund release — December 3, 2026

## Result

The authenticated Stay a Sec staging wallet now offers the approved seven-calendar-day satisfaction guarantee without requiring a reason or rating. It returns the remaining simulated session charge and confirmed session tip, shows both reversals on the receipt, and prevents a second refund. This closes the simulated-wallet gap found in the [December 2 audit](APPLICATION-AUDIT-2026-12-02.md). It does not implement a real payment refund or make the paid service launch-ready.

- [Updated staging application](https://human-connection-staging.kudeshiakudeshia.workers.dev/beta): publicly reachable for product review; host applications and account features require Auth0 sign-in. Wallet funds and calls remain simulated. The submitted host-media bucket remains private.
- [Public interactive demo](https://gauravkudeshia.github.io/human-connection/): fictional browser simulation, available without an account.
- [Refund policy preview](https://gauravkudeshia.github.io/human-connection/policies/refunds.html): still a draft, with the simulation's behavior stated explicitly.

## Implementation and audit checks

The server owns the deadline: 11:59:59.999 p.m. UTC on the seventh calendar day following the session's end. The public simulator and marketplace share the date helper. The customer must own an ended session and have an active account. No explanation, rating or staff decision is required for the simulated guarantee.

The claim and both ledger reversals commit atomically through one database statement and its trigger. A failed tip reversal rolls the entire claim back. Existing partial staff corrections are preserved; the guarantee reverses only the remaining charge, tip, host amount and platform amount. Concurrent requests, a racing tip, retries and requests after the cutoff are covered by regression tests. A successful claim remains retrievable after the deadline. Refunds settle any other active simulated call before adding balance, to avoid funding elapsed time retroactively.

The receipt retains the original tip, shows separate session/tip refunds and the final net amount, and removes the tip and claim controls after a full refund. It explicitly says that this is a simulated wallet return and no real card refund is issued.

## Verification

- **303 automated tests passed, with no failures or skips.** The six new wallet cases cover ownership/account status, session state, the exact UTC cutoff, partial corrections, concurrent claims, transaction rollback, racing tips and request-key reuse. The HTTP journey also checks ownership rejection, the refund response, receipt totals and the production gate.
- Changed-file ESLint, TypeScript, the Pages generator and the framework/Worker build passed.
- Browser-tested the actual receipt component against an in-memory database running the real marketplace wallet service and migrations. A session charged $0.05 plus a $2.00 tip returned $2.05, restored the $10.00 balance, and displayed $0.00 net after reload.
- At 320px width, the receipt had no horizontal document overflow. Tab reached the refund control with a visible focus outline; Enter submitted the claim. The desktop receipt also rendered correctly.
- Hosted verification reached the updated Stay a Sec welcome page through the existing Cloudflare sign-in. The page showed the simulator banner, laughing photograph and correct published policy links. Application sign-in reached Auth0. No account password was entered and no hosted customer/host/admin session or real call was completed in this check.

The local browser fixture is a verification harness, not the hosted application. These checks do not substitute for independent authenticated hosted journeys, provider reconciliation, a security review or physical-device accessibility testing.

## Deployment evidence

The access statement in the original December 3 deployment record below describes that deployment's configuration. Staging access was subsequently opened to visitors; this did not make the host-media R2 bucket public. Account and host workflows still require application sign-in.

The additive `marketplace-wallet-guarantees.sql` migration is in the canonical migration list. The remote D1 database contains the new table and all three expected triggers. A pre-migration export was saved locally under the ignored `.wrangler/hosted-staging/backups/` directory with owner-only file permissions. No backup or secret value is committed to GitHub. This export is not evidence of a completed restore drill.

- Worker version: `8e510d39-9c69-469a-8240-38d5247c3aa9`, serving 100% of the deployment.
- Deployment ID: `68ea452e-cfa8-4df0-9196-22d7f4823f59`.
- Previous Worker version: `9b94b5dc-8cc6-4105-b763-071ff29f59b5`. The migration is additive; rolling the Worker back does not require deleting claim or ledger records.
- Pre/post-deployment API comparisons confirmed unchanged D1, plaintext variables and secret binding names. Existing secrets were preserved without reading their values.
- Anonymous `/beta` requests still redirect to Cloudflare Access. Access protection was not relaxed.
- Verified remote settings: staging mode, wallet simulation enabled, Daily test rooms disabled, notifications disabled, guest invitations disabled, no media-storage binding and no scheduled triggers. These are now remote observations, not assumptions based only on local configuration.

## Still required before a paid launch

1. **Approved real payments and refunds:** provider acceptance, funding model, charge/tip/refund/dispute reconciliation, original-payment-method returns and host payouts. The legacy non-wallet sandbox refund path remains staff-reviewed. The simulated guarantee must not be presented as a completed live provider integration.
2. **Effective policies and operations:** approve effective dates and applicable terms, define actual retention periods, verify a monitored support/refund inbox, and exercise privacy processing and incident response. Published policy pages remain drafts.
3. **Hosted operations:** configure and verify private profile-media storage, notifications, scheduled work, backups/restores and independently authenticated customer/host/admin journeys. Real provider calls remain disabled in this deployment.
4. **Identity-provider presentation:** the application itself says Stay a Sec, but Auth0's hosted login still displays the tenant name and “Human Connection Staging.” Its hosted branding needs a separate account configuration update.
5. **Broader validation:** screen-reader and physical-device testing, security assessment and brand/domain/trademark clearance remain outside this release's evidence.
