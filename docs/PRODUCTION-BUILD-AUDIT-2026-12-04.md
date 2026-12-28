# Production Build and Readiness Audit

Reviewed December 4, 2026.

## Decision

- **Optimized application build:** passed in an isolated copy of the repository using the locked dependencies and Node 24.23.0.
- **Production deployment readiness:** blocked.
- **Live marketplace readiness:** blocked.

The successful compile emitted a Worker entry point and client assets. It did not create a release artifact suitable for this marketplace: the generated Wrangler configuration names a generic `human-connection` Worker, binds a placeholder `DB` database ID, and has no marketplace D1/R2 bindings or production settings. The generated artifact was kept in a temporary isolated directory; no deployment was performed.

The ignored local staging configuration is separate from that generated build config: it names `human-connection-staging` and declares `MARKETPLACE_DB` and `MARKETPLACE_MEDIA` bindings. It contains no scheduled trigger. This is staging configuration, not production configuration; reading the file does not verify the current remote bindings or inspect secret values.

## Release blockers

1. **The server is staging-only.** `marketplaceStorage()` requires `MARKETPLACE_MODE=staging`, and the payment and Daily webhook routes also reject other modes. The production code path does not exist yet. Wallet simulation is also scoped to staging.
2. **There is no approved live payment provider.** The only payment adapter shown in the code is Stripe sandbox; it requires `sk_test_` and stops if Stripe returns a live-mode object. There is no Paddle adapter. Paddle's current AUP says primary human-service offerings are not a good fit and prohibits marketplaces enabling non-Paddle sellers, payment services, and stored value. Human Connection's host marketplace and proposed wallet intersect those restrictions, so Paddle needs to approve the exact service and funds flow in writing before implementation.
3. **The production money model is unresolved.** Who sells the service, holds customer funds, pays hosts, handles unused wallet balances, refunds, taxes, disputes, and payout reversals must be decided and reviewed. Test transfers do not pay hosts' bank accounts.
4. **No production Worker configuration is ready.** The checked-in Cloudflare file is an isolated staging example with placeholder resource IDs and disabled defaults. The build-generated config does not include the marketplace bindings. Production needs separate Worker, D1, R2, domain, secret and rollback configuration.
5. **Customer-facing policies remain drafts.** The site and README identify the Terms, Privacy, Refund, Safety and Host documents as drafts. The seven-day refund promise is simulated; provider-backed refunds have not been verified.
6. **Hosted operational verification is incomplete.** There is no recorded end-to-end production-like evidence for provider payments/refunds, two-user Daily sessions, verified host media moderation, staff coverage, alert receipt, restore, security review and device/accessibility checks.

## Safety and data boundary

Keep host applications and submitted media in private storage with authenticated, role-checked review. Publicly exposing the R2 bucket would expose unreviewed host images and introduction videos. A reviewed profile asset may be made public only through a separate, explicit publication flow with host consent and moderation.

## Next release sequence

1. Get written provider eligibility for the actual service and funds flow; otherwise choose an eligible marketplace-capable processor and revisit wallet funding.
2. Finalize the merchant, host compensation, refunds, tax, disputes and payout model; publish reviewed policies and implement the approved model.
3. Add a separate production Worker configuration and production-safe server mode, bindings, secrets, domains, monitoring and rollback procedure.
4. Run hosted end-to-end payment, refund, media, Daily, role, privacy, alert, recovery, security and accessibility verification with named operators.
5. Only then create and deploy the production release.

## Evidence

- [Production readiness checklist](PRODUCTION-READINESS-CHECKLIST.md)
- [Production architecture](PRODUCTION-ARCHITECTURE.md)
- [Provider integration decisions](PROVIDER-INTEGRATION-DECISIONS.md)
- [Wallet provider gates](WALLET-PROVIDER-GATES.md)
- [Paddle acceptable use policy](https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle)
- [Stripe prohibited and restricted businesses](https://stripe.com/legal/restricted-businesses)
