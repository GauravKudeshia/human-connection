# Stay a Sec

[Staff dashboard, permissions and reporting guide](docs/STAFF-CONSOLE.md)

[Private US beta setup and audit](docs/PRIVATE-BETA.md) · [Administrator](https://human-connection-staging.kudeshiakudeshia.workers.dev/admin/login) · [Host studio](https://human-connection-staging.kudeshiakudeshia.workers.dev/host/login)

The account workspace requires a personal invitation and a verified email. Calls and funds are simulated. The public demo has no connection to beta records.

[December 23 readiness audit](docs/READINESS-2026-12-23.md) · [Account workspace](https://human-connection-staging.kudeshiakudeshia.workers.dev/beta) · [Previous staging release](docs/STAGING-RELEASE-2026-12-22.md)

Use the account workspace for sign-in. The root and old sign-in bookmark lead to the fictional demo. The release check now verifies the exact build, sign-in recovery, locked-down workspaces, private media and anonymous access. Calls and wallet funds remain simulated.

Stay a Sec helps people choose a short activity for the moment: **Make Me Laugh**, **Hear Me Out** or **Distract Me**. The public GitHub Pages site is a free fictional demo; the separate signed-in application is a controlled staging simulator, not a live paid service.

[Open the public interactive demo](https://gauravkudeshia.github.io/human-connection/). It uses fictional hosts, simulated payments and simulated rooms. It needs no account or payment card. Its role previews never grant access to the staging database.


[Pricing preview](https://gauravkudeshia.github.io/human-connection/pricing.html) and [policy previews](https://gauravkudeshia.github.io/human-connection/policies/) are public review drafts. The Terms, Privacy, Refund, Safety and Host documents are not yet effective live-service policies. The intended seven-calendar-day satisfaction guarantee is simulated in the public demo and authenticated staging wallet, including reversal of a confirmed session tip; real payment refunds remain provider-dependent.

[Open the publicly reachable staging application](https://human-connection-staging.kudeshiakudeshia.workers.dev/beta). The page is open to visitors; host applications and account features require Auth0 sign-in. Host application details are stored in the staging D1 database and submitted photos/introduction clips use a private R2 bucket. Wallet funds and calls remain simulated. This is not a live production marketplace. See the [December 3 refund release](docs/STAGING-REFUND-RELEASE-2026-12-03.md), [production readiness checklist](docs/PRODUCTION-READINESS-CHECKLIST.md), and [December 4 production build audit](docs/PRODUCTION-BUILD-AUDIT-2026-12-04.md) for verification limits and launch gates.

Read the [full prompt compliance audit](docs/AUTONOMOUS-PROMPT-COMPLIANCE-2026-12-14.md) for current capability status and the [QA evidence](docs/QA-AND-TEST-EVIDENCE.md) for verification limits. The [earlier Master Prompt record](docs/MASTER-PROMPT-COMPLIANCE.md), V1.3 and November 14 records are historical snapshots.

The [V3 pricing and wallet review](docs/WALLET-V3.md) describes the isolated simulator, including configuration, immutable pricing, refund policy, verified review milestones, and known limits. [Provider approval gates](docs/WALLET-PROVIDER-GATES.md) cover the separate real-money decision.

## Run and test locally

Use Node **22.14+** and npm. Install with `npm ci`. Run:

```sh
npm test
npm run lint
node node_modules/typescript/bin/tsc --noEmit
npm run build
npm run build:pages
```

`npm run preview:pages` serves the standalone demo at `http://127.0.0.1:4195`. `docs/index.html` also opens directly in a current browser. `npm run dev -- --host 127.0.0.1 --port 4212` serves the existing Worker application. `/beta` opens the connected staging interface and explains when account configuration is unavailable.

The automated tests use transactional SQLite behind the D1 statement interface, local identity fixtures and injected provider responses. They exercise real application services and HTTP Request/Response routing. They do not contact provider accounts or establish actual calls.

Run `npm exec -- playwright install chromium`, then `BROWSER_CHANNEL=chromium npm run test:browser` for the isolated demo, beta recovery and staff queue checks. Chrome is the local default; set `BROWSER_CHANNEL` to use the installed Playwright browser. The runner starts and stops its own local server. The same scripts run in read-only CI with pinned Playwright/axe development dependencies. See the [current verification record](docs/PRODUCTION-PREPARATION-2026-12-15.md#verification-record) for coverage and limits.

## Configure the separate marketplace

1. Copy `.env.example` to ignored `.dev.vars`. Keep credentials out of source control, browser code and chat.
2. Run `npm run db:marketplace:local`. It applies the migrations in [the canonical order](db/marketplace-migrations.mjs) to the local `MARKETPLACE_DB` in `wrangler.staging.example.jsonc`. This script rejects arguments and never uses `--remote`.
3. Run `npm run build`, then `npm run start:marketplace:local`. The example configuration uses isolated marketplace database/media bindings and defaults the marketplace to disabled. Preserve the original demo `DB` binding in its existing configuration.
4. Configure a managed OIDC tenant: issuer, access-token audience, JWKS URL, client ID/secret, and the exact application origin. Register `/api/marketplace/auth/callback`. Configure hosted sign-up, verified email, account recovery and staff MFA. Create a server-only random 32-byte session secret in the documented base64 format.
5. Set `HC_MARKETPLACE_ENABLED=true` and `MARKETPLACE_MODE=staging` only in the isolated local/staging configuration. `/beta` then uses hosted OIDC/PKCE and encrypted, revocable HttpOnly sessions. Verified Bearer tokens are also accepted. Browser-supplied identity headers are ignored.
6. Bootstrap staff roles through a trusted database operator. Customers cannot assign roles. Host acceptance requires server-owned approval, verification, certification, current heartbeat and an available global claim. Staff decisions require assigned permissions and recent MFA.
7. For an authorized Stripe test account, configure the three `STRIPE_SANDBOX_*` values and `/api/marketplace/stripe-webhook`. The browser receives only a test publishable key and owned checkout secret. Live keys/responses are rejected. Reconcile actual sandbox captures, partial/full refunds, tips, fees and disputes before any pilot.
8. For an authorized Daily test account, configure its key, webhook secret and `DAILY_ALLOW_TEST_ROOMS=true`. Register `/api/marketplace/daily-webhook`. Verify two independent authenticated browsers, device permissions, network loss and reconnection. Trusted signed provider attendance determines delivery; frontend callbacks do not award earnings.
9. Configure the private `MARKETPLACE_MEDIA` R2 binding for authenticated introduction clips and reviewed profile photos. No public bucket or identity document upload is used.
10. Configure the example minute cron and an authorized sandbox notification destination to exercise leased outbox delivery, alerts, expiry, financial retries and reviewed privacy processing. Notification delivery remains unconfigured by default.

The automated checks below do not establish the configuration or operating status of any hosted identity, payment or video account. Verify each deployed environment and its provider callbacks independently before a live pilot.

## Financial and privacy controls

Base and tip refunds support monotonic cumulative amounts and immutable compensation. The simulated wallet lets a customer claim the full remaining session charge and confirmed tip within seven calendar days, without staff review. The legacy sandbox payment flow and staff-entered corrections retain their finance authorization requirements. Test connected-account transfers require a separate disabled-by-default `MARKETPLACE_ALLOW_TEST_TRANSFERS` gate, settled journal balances and a different finance approver. These transfers are not bank payouts. Production merchant structure and bank payout dispatch remain approval-dependent work.

Account closure immediately revokes access and availability. Scheduled private-data erasure requires an explicitly reviewed retention policy and every duration in `.env.example`; destructive processing defaults off. Legal/safety/financial holds preserve required evidence. [Privacy operations](docs/PRIVACY-RETENTION-OPERATIONS.md) describes receipts, holds, retries and the limits of R2/database coordination. External provider account deletion remains a separate operation.

Optional anonymous visit analytics are off by default, use a 24-hour HttpOnly opaque token, retain visit records for 31 days and never link the token to an account. Selection conversion covers consenting visits only. Other analytics derive from actual application events/journal entries and display denominators and cohort maturity.

## Existing prototype HTTP regression

The original full-stack simulator remains separately testable. Apply `drizzle/0000_faulty_clea.sql` to a disposable local demo `DB`, start the existing development server, then run `TEST_BASE_URL=http://127.0.0.1:4212 npm run test:http`. This suite resets its fictional workspace; run it only against disposable local data. It is separate from the normalized marketplace HTTP journey tests included in `npm test`.

## Staging and public publishing

GitHub Pages serves `docs/index.html` and cannot execute authentication, database, payment or video routes. `npm run build:pages` rebuilds the static demo, pricing preview and policy previews. Any authenticated marketplace deployment uses a separate Worker environment; the public Pages site does not establish that environment's readiness.

A hosted staging environment needs a reviewed copy of the example configuration, isolated D1/R2, server secrets, restricted access, migrations, callback destinations and a restore drill. No staging resources are provisioned by local scripts. Live charges, paid stranger calls, real payouts and customer communications require approved policies, provider fit, operational ownership and verified controls before launch.

## Engineering records

- [December 15 production preparation](docs/PRODUCTION-PREPARATION-2026-12-15.md) — release checks, operational health, 333 tests, 20 migrations and explicit launch blockers

- [December 14 comprehensive audit and fixes](docs/APPLICATION-AUDIT-2026-12-14.md) — current local acceptance criteria, 314 tests, browser results, research and launch blockers
- [Current gap audit](docs/RESEARCH-IMPLEMENTATION-GAP-AUDIT.md) and [Master Prompt compliance](docs/MASTER-PROMPT-COMPLIANCE.md)
- [Architecture](docs/PRODUCTION-ARCHITECTURE.md), [roadmap](docs/IMPLEMENTATION-ROADMAP.md), [readiness](docs/PRODUCTION-READINESS-CHECKLIST.md)
- [Security](docs/SECURITY-THREAT-MODEL.md), [provider decisions](docs/PROVIDER-INTEGRATION-DECISIONS.md), [operations](docs/BETA-OPERATIONS-RUNBOOK.md)
- [QA evidence](docs/QA-AND-TEST-EVIDENCE.md) and [asset credits](ASSETS.md)
- [Latest staging refund release](docs/STAGING-REFUND-RELEASE-2026-12-03.md) — customer guarantee, 303 tests, mobile/keyboard checks and verified deployment settings
- [December 2 application audit](docs/APPLICATION-AUDIT-2026-12-02.md) — original refund and pricing findings, fixes and launch gaps
- [Stay a Sec release audit](docs/STAY-A-SEC-RELEASE-AUDIT.md) — three-pass review of the public demo, policies, and remaining paid-launch gates
- [V3 implementation tracker](docs/MASTER-IMPLEMENTATION-TRACKER.md), [research evidence](docs/RESEARCH-EVIDENCE-MATRIX.md), [competitor patterns](docs/COMPETITOR-ANALYSIS.md), and [unit economics](docs/MARKETPLACE-ECONOMICS.md)

Preserve the cream, forest-green and terracotta identity, the three experience choices and the existing demo regression coverage. No social feed, random stranger chat, AI host, clinical treatment, default recording or invented real-host performance is introduced.

The V3 staging entry routes are `/login` for customers, `/host/login` for applicants and hosts, and `/admin/login` for assigned staff. They share one OIDC identity. Staff access requires a stored role and recent MFA, with separate authorization checks on each privileged API operation.
