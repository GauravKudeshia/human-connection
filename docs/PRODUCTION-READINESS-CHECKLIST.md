# Production readiness checklist

See the [December 23 readiness audit](READINESS-2026-12-23.md) for the latest engineering evidence and launch blockers. [December 22](STAGING-RELEASE-2026-12-22.md) is the preceding staging release.

Reviewed December 23, 2026. **Live launch remains gated.** Local engineering evidence is recorded in [QA](QA-AND-TEST-EVIDENCE.md); [Master Prompt compliance](MASTER-PROMPT-COMPLIANCE.md) maps actual capabilities and remaining work. The optimized build passed, but its generated Wrangler config is not the marketplace deployment config; see the [build audit](PRODUCTION-BUILD-AUDIT-2026-12-04.md). A checked local item does not approve live operation.

## Local engineering evidence

- [x] Preserve the demo, repository history, original regressions and dedicated development branch.
- [x] Implement normalized ownership/roles, atomic claims/expiry, trusted quotes and isolated provider boundaries.
- [x] Implement managed-auth browser flow, connected role interfaces, host review/certification/media and account suspension.
- [x] Implement sandbox financial records, partial/full base/tip refunds, fees/disputes and test transfer accounting.
- [x] Implement private-room/attendance/shared-activity code, including no-join and reconnection failure handling.
- [x] Implement durable operations, scoped safety/finance permissions, alerts, retention/holds and privacy receipts.
- [x] Implement requested analytics definitions with genuine-record denominators and maturity/coverage limits.
- [x] Run documented automated, build, local migration and one-engine responsive checks.
- [x] Add MFA-protected operational diagnostics, bounded maintenance evidence, release preflight/smoke tools and automated browser/accessibility CI.
- [x] Verify identity-provider outage recovery without creating sessions or allowing callback replay.

## Actual isolated staging verification

On December 7, the staging deployment record showed version `79787ae6-008a-4fad-8c1c-144a18d98366` receiving 100% of traffic. A browser review confirmed that `/beta` labels the wallet and calls as simulated and that `/become-a-host` says applications are for testing only, with no live profile or paid role. The generic `/beta/guest` route reported that an updated invitation link is required. The public Pages site continues to present fictional hosts and no real charges. This review did not sign into Auth0 or inspect secret values, test provider transactions, or verify physical devices. The staging Worker uses separate marketplace D1 and private R2 resources; the checked-in example and generated build config are not production settings.

- [x] Check the active staging version, D1/R2 bindings, encrypted secret names, anonymous denials and simulation settings.
- [ ] Confirm operator ownership and full role access. Provision a separate production environment after approval of the operating and provider model.
- [ ] Exercise independent managed customer/host/reviewer/safety/finance accounts, verified email, recovery, sign-out, suspension, MFA and JWKS rotation.
- [x] Match the remote staging schema to all 20 canonical migrations.
- [ ] Run hosted multi-client contention, load and object-access checks.
- [ ] Exercise actual Stripe sandbox checkout/callbacks, cumulative partial/full refunds, tips, fees, disputes and account transfer reconciliation.
- [ ] Establish two actual authenticated browsers in a Daily private room; verify permissions, audio/video, reconnection, ending, report/block and activity synchronization.
- [ ] Verify actual private media moderation/access, upload failure cleanup and bucket protections. The R2 bucket must remain private; only reviewed profile assets may be displayed through authorized application routes with host consent.
- [x] Deploy the staging minute schedule and confirm a successful run in D1.
- [ ] Configure authorized sandbox notification delivery and prove alert receipt, retry cutoff, role routing and incident ownership.
- [ ] Export/restore a separate hosted database and exercise provider reconciliation after recovery.
- [x] Verify that R2 has no public development URL or custom domain. Exercise upload recovery, authorization and playback in disposable Worker storage.
- [x] Rebuild the exported staging schema and verify a synthetic backup and restore with integrity and foreign key checks.
- [x] Run the public journey, failure recovery, privacy and staff queues on Chromium, Firefox and WebKit.
- [ ] Complete physical-device, screen-reader and independent deployed security review.

## Operator, policy and provider approval

- [ ] Approve actual service/merchant model with the processor, including taxes, charges, refunds, disputes and transfer responsibility.
- [ ] Design and verify production bank payouts under that approved model. Test connected-account transfers do not satisfy this item.
- [ ] Approve adults-only/U.S./platonic/non-clinical policies and the actual age/identity assurance process.
- [ ] Recruit and verify genuine hosts; review auditions, training, consent, introductions/photos and per-experience certification.
- [ ] Assign named safety/finance operators and coverage; rehearse escalation, incidents, suspensions and appeals.
- [ ] Approve location-specific distress/emergency messaging through qualified review.
- [ ] Approve retention durations, deletion exceptions, immutable evidence handling and external-provider erasure process. Destructive scheduling defaults OFF.
- [ ] Review backup access, recovery objectives, access logs, monitoring and production hosting controls.

## Explicit live activation

- [ ] Record responsible approvers, evidence, environment, allowed service, provider account and rollback owner.
- [ ] Obtain explicit authorization for production publishing, live payments, real stranger calls, real payouts and any customer communications.

Environment flags alone do not satisfy any unchecked item. Do not describe this branch as a live, staffed or production-certified marketplace.
