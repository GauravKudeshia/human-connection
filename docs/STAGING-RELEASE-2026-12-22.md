# Stay a Sec staging release · December 22, 2026

[Open the customer app](https://human-connection-staging.kudeshiakudeshia.workers.dev/beta) to sign in with Auth0. [Become a host](https://human-connection-staging.kudeshiakudeshia.workers.dev/become-a-host) opens the application instructions. Both use the staging database. [The public demo](https://gauravkudeshia.github.io/human-connection/) works without an account and uses fictional hosts. Wallet activity and calls remain simulated.

## Release and rollback

Cloudflare assigned 100% of `human-connection-staging` traffic to version `153da63f-da7a-41e6-a1d9-69d8009a5bfb` at 21:16 UTC. [Source revision ba477c5](https://github.com/GauravKudeshia/human-connection/commit/ba477c5a51ce68a82c47d433b07f4930eeaf1486) is the fingerprint returned by [/healthz](https://human-connection-staging.kudeshiakudeshia.workers.dev/healthz). The release was deployed directly to staging from the wallet branch. The public demo was checked separately. There was no merge to main or change to GitHub Pages.

The previous Worker version was `79787ae6-008a-4fad-8c1c-144a18d98366`. If a rollback becomes necessary, restore that version on the same staging Worker and review the schedule separately. There was no trigger before this deployment. Retain the additive `mp_maintenance_state` table. Recheck routing, the D1 and R2 bindings, simulation settings and authentication after a rollback. A version rollback alone does not verify those controls.

## Findings and checks

- The original sign-in bookmark led to a missing page. The root and `/signin-with-chatgpt?return_to=/` now redirect to the public demo. An external return address was ignored. Use `/beta` for account access. The initial hosted check saw a 404 on the legacy path and a follow-up saw a transient 404 on liveness. Subsequent checks passed without a second deployment. The original bookmark also opened the demo in a browser.
- A fresh npm audit flagged [GHSA-mc5p-3gj7-h877](https://github.com/advisories/GHSA-mc5p-3gj7-h877) in the transitive Recharts dependency `es-toolkit`. The lockfile now resolves 1.54.0 instead of 1.50.0. No direct application use of the affected template function was identified. A clean install and repeat audit reported zero known advisories.
- [GitHub verification](https://github.com/GauravKudeshia/human-connection/actions/runs/51171694990) passed. The local run also passed 333 tests with zero skipped, lint, TypeScript, the Worker and Pages builds, and the sandboxed Chrome journey and axe checks. Vinext still reports incomplete static route classification.
- Wrangler preflight and dry-run packaging passed. After deployment, Cloudflare reported the expected staging bindings, all four encrypted secret names, no variable differences, disabled previews, 10% log sampling, query redaction and disabled invocation logs. The upload was 989.24 KiB compressed. Cloudflare reported 17 ms startup for this package. This is not an end-user latency measurement.
- The remote D1 schema matched all 195 prior marketplace objects. Only the operational table was added. All 196 resulting definitions matched the 20 canonical migrations after whitespace and creation-clause normalization. No customer records were exported.
- All ten release checks passed after rollout, including the deployed fingerprint, fixed redirects, entry pages, anonymous session, protected endpoints and the Auth0 redirect with PKCE, state, nonce and secure cookie attributes. Nine additional checks passed for health methods, session privacy and anonymous denial of media, bookings, introductions, verification records, wallet and finance data.
- The hosted customer and host buttons both reached the Auth0 Welcome form. No credentials were entered. The customer page fit at 320, 390 and 1280 CSS pixels. The host application instructions fit at 390. The customer, host, application and staff pages returned 200 with noindex. Pricing and all five linked policy previews returned 200 and remain drafts.
- The prior Worker had a scheduled handler but no schedule. The new version registers a [one-minute trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/). D1 recorded distinct successful runs at 21:21:07 and 21:22:08 UTC with empty failure lists. This confirms enabled maintenance ran. Disabled provider tasks and staff delivery still require separate testing.

## What remains before paid use

**High priority.** Complete real sign-in callbacks, recovery, sign-out, role enforcement and recent staff MFA with independent test accounts. Verify uploads, moderation, bucket permissions, genuine two-person calls, notification delivery and operator coverage. The present real-time adapter supports two participants. Wallet calls are simulated. The deployment retained the media binding and rejected anonymous application reads. The audit did not independently inspect bucket-level public access settings.

**High priority.** The payment model still needs provider acceptance and implementation. This release cannot charge customers or pay hosts. Policy previews still require effective approval. Guest invitations, Daily test rooms, outbound notifications and policy-driven privacy purges remain off.

**Further verification.** Rehearse recovery from a hosted backup, run load and concurrency tests, and check physical devices and screen readers. See the [production checklist](PRODUCTION-READINESS-CHECKLIST.md) and [preparation procedure](PRODUCTION-PREPARATION-2026-12-15.md).

## Verification record

The run used Node 24.24.0, Wrangler 4.171.0 and the locked dependency tree. Commands included `npm ci`, `npm audit --json`, `npm test`, `npm run lint`, `npm exec -- tsc --noEmit --incremental false`, `npm run build`, `npm run build:pages` and `BROWSER_CHANNEL=chrome npm run test:browser`. Release checks used `scripts/check-staging-release.mjs` with the ignored staging candidate and current secret-name inventory, followed by Wrangler packaging, the additive migration and the targeted staging deployment.

Recheck the deployed release with the following command. The optional sign-in check starts a short-lived authorization transaction without submitting credentials.

```sh
npm run check:deployment -- https://human-connection-staging.kudeshiakudeshia.workers.dev ba477c5a51ce68a82c47d433b07f4930eeaf1486 --auth-start
```

The local evidence directory is `../stay-a-sec-staging-2026-12-22/`. It includes the initial mixed responses, subsequent checks, build and source hashes, schema match, browser observations, and sanitized deployment information. It excludes auth cookies, credentials and raw Worker configuration.
