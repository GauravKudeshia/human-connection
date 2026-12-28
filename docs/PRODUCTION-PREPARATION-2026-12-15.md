# Stay a Sec — production preparation

This is the December 15, 2026 preparation record. The [December 22 deployment report](STAGING-RELEASE-2026-12-22.md) supersedes the access, migration, CI and release status below. The [full prompt audit](AUTONOMOUS-PROMPT-COMPLIANCE-2026-12-14.md) retains the wider product assessment.

**Result: the staging release candidate passes its local engineering checks. A live paid launch is not ready.** The application still lacks an approved live payment/wallet/payout integration, actual provider acceptance evidence and operating coverage. Public Pages is a fictional demo. The signed-in application is an isolated staging simulator. No flag changes those limits.

## Completed in this increment

| Area | Implemented behavior | Evidence |
| --- | --- | --- |
| Operational health | Admin-only **Service health** page reports configured/missing integrations, stale/failed maintenance and launch limitations. Requires a stored admin role and recent MFA before reading operational data. | Role/MFA denial, redaction, missing-schema and stale-state tests; responsive browser checks and automated accessibility. |
| Background jobs | All existing maintenance tasks run independently so one failure does not skip unrelated expiry or privacy work. A single bounded database row records run state, latest success and failed task names. Old overlapping completions cannot overwrite a newer run. | New migration, seven maintenance/readiness regressions and a successful scheduled invocation in the compiled local Worker with actual D1 storage. |
| Deployment controls | Preflight validates staging target, D1/R2 bindings, simulation gates, artifacts, worker-first routing, minute cron, release fingerprint, encrypted-secret names and redacted logging. It rejects plaintext secrets in configuration. | Five release/smoke regressions and Wrangler packaging dry-run. Current target secret inventory remains unverified, so the real candidate correctly does not pass the complete preflight. |
| Release visibility | Public `/healthz` returns only service name, liveness and a non-secret release fingerprint. It does not query the database or certify readiness. A smoke command checks the artifact, redirects, workspaces, anonymous boundaries and optional OIDC start. | Ten checks passed against the final local Worker. The OIDC start used the existing provider's public discovery endpoint and a disposable local session key; no account login was completed. |
| Sign-in reliability | Network errors, timeouts, malformed provider responses and upstream token outages return a safe retryable 503. Invalid metadata fails closed. Consumed callback transactions cannot be replayed after an upstream failure. Auth responses are non-cacheable and suppress referrers. | Three new provider-failure regressions plus the existing PKCE, nonce, revocation, CSRF and MFA tests. |
| Continuous verification | Pinned Playwright and axe development tools, an isolated browser-test runner and read-only CI cover the public journey, account recovery, visit erasure, staff pagination and service health. | All three browser scripts passed locally; no axe violations in the tested states. Hosted CI status must be checked on the published revision. |

This release also retains the December 14 fixes: the fixed public-demo redirect for root/legacy sign-in, recoverable account loading, reachable staff queues, host discovery query reductions, applicant polling and language empty-state improvements, visitor erasure, staging noindex and dependency updates. Existing user changes to the beta entry page are preserved.

## Verification record

Executed using official Node 24.24.0 and the locked dependencies in a disposable checkout, without replacing the workspace's shared dependency directory.

| Command / check | Actual outcome |
| --- | --- |
| `npm test` | **333 passed, 0 failed, 0 skipped.** |
| `npm run lint` | Passed with no warnings or errors. |
| `npm exec -- tsc --noEmit --incremental false` | Passed. |
| `npm run build` | Worker/client build passed. Vinext still reports its documented static route-classification limitation. |
| `npm run build:pages` | Static demo/pricing/policy build passed. |
| `npm audit --json` | Zero reported vulnerabilities across all severities, including development dependencies. |
| `npm run test:browser` | Full demo at 1440, 390 and 320 px; five account recovery/visit cases; five staff queues and service health at three widths. No page errors or horizontal overflow in the checked journeys. |
| Automated accessibility | Axe WCAG 2 A/AA and 2.1 AA checks passed for public home/refund dialog, account recovery/erasure, five staff queues at 390 px and service health at all three widths. This does not replace screen-reader or physical-device testing. |
| `npm run db:marketplace:local` | All **20** canonical migrations applied successfully to disposable local D1. No remote database was modified. |
| Compiled local release smoke | **10/10 passed**, including fixed redirects, public liveness, HTML workspaces, session boundary, protected endpoint denial and OIDC/PKCE start. |
| Local scheduled handler | `/__scheduled` returned 200; D1 recorded `PASSED`, no failed task names and a successful-run timestamp. |
| Staging packaging | `wrangler deploy --dry-run` passed against the prepared staging candidate. Nothing was deployed by this command. |
| Target preflight | Blocked only on current encrypted auth/session-secret inventory verification. An empty, explicitly unverified inventory was used; no values were invented. |
| Git review | Whitespace check, sensitive-file exclusion and final diff reviewed before publishing the branch. |

The earlier prototype HTTP lifecycle passed on December 14; that separate historical result is not counted as a fresh December 15 run. Browser fixtures use fictional identities and local databases, not hosted staff accounts. Provider login completion, charges, payouts, actual calls, media devices and hosted recovery remain unverified.

The first GitHub CI run passed installation, dependency audit, all tests, lint, types and both builds. Browser startup failed because the moving `ubuntu-latest` runner used Ubuntu 26.04 and denied the downloaded Chromium binary a sandbox. CI now selects Ubuntu 24.04 and its installed Google Chrome, keeping `chromiumSandbox: true` and the existing security policy. The subsequent run must pass before claiming hosted CI completion. [Runner software inventory](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md).

Local evidence is stored outside the repository in `../stay-a-sec-production-readiness-2026-12-15/`, with a SHA-256 manifest. It excludes credentials, auth cookies, raw provider messages and account configuration values.

## Deployment state and next procedure

No new Cloudflare deployment or remote migration occurred during this increment. Wrangler's saved OAuth access had expired. A narrow renewal was attempted; Safari first showed a dashboard-unavailable error, then reached a signed-out login page. No broad default OAuth grant, billing permission, subscription, live payment or public bucket was enabled. Plugin discovery found no available Cloudflare alternative in its search results.

The ignored candidate is `.wrangler/release-candidate/wrangler.staging.json`. It targets the existing `human-connection-staging` Worker and its existing isolated bindings. It declares the minute cron, routes and observability settings in configuration, preserves dashboard variables and references the verified build. Do not substitute the generated demo Wrangler configuration.

After restoring authorized access:

1. Inspect the actual target account, active deployment, D1/R2 bindings, schedule and secret **names**. Record the existing deployment/version for rollback. Do not export or print secret values.
2. Verify all earlier marketplace migrations and apply the additive `db/marketplace-maintenance.sql` only to the isolated staging database. Keep the table when rolling back code; it contains operational telemetry only.
3. Set `MARKETPLACE_RELEASE` to the reviewed source revision/fingerprint. Use `wrangler secret list --config <candidate>` to save a current name inventory in the ignored release directory. Run `npm run check:staging -- <candidate.json> <secret-names.json>` and resolve every failure.
4. Deploy the reviewed candidate under the existing staging authorization. Inspect the resulting deployment/version, schedule, private media binding and retained gates.
5. Run `npm run check:deployment -- <staging-origin> <expected-release> --auth-start`. Then use a real MFA-authenticated admin to inspect **Service health** and confirm a successful scheduled run after propagation. Healthz alone does not satisfy this step.
6. Complete hosted sign-up/recovery/MFA, independent customer/host journeys, actual Daily calls, media upload/moderation, provider callbacks, operator notification receipt and a database restore/reconciliation rehearsal. Record results and failures rather than promoting configuration presence to verification.

This is a controlled staging procedure. Live activation still requires the work below.

## Remaining launch blockers

| Priority | Requirement | What unblocks it |
| --- | --- | --- |
| High | Live payment processor, stored-value wallet model, refunds, tips, taxes, disputes and host bank payouts are not implemented/accepted for production. The existing adapter accepts Stripe **test** keys only; it is not a Paddle live integration. | Written provider acceptance of the actual service and funds flow, followed by the corresponding live adapter, reconciliation and payout implementation/testing. A provider acknowledgement or account sign-in is not approval. |
| High | Current target access and the new hosted release are unverified. | Restore Cloudflare sign-in/Wrangler access, inspect target state, migrate/deploy and collect hosted evidence. |
| High | Real authenticated host/customer sessions, room behavior, media permissions and provider callbacks have not passed end-to-end hosted acceptance. Wallet calls are simulated and the Daily adapter is two-person. | Authorized independent test accounts and devices, then recorded hosted rehearsals. Actual three-person media remains separate implementation work. |
| High | Genuine host supply, safety/finance ownership, incident coverage and approved retention configuration are absent from the verification record. | Named responsible operators, real host review/training, retention decisions and operational rehearsals. Destructive retention stays disabled until reviewed. |
| Medium | Physical devices, independent browser engines, screen readers, hosted load and restore/recovery targets remain unverified. | Execute the acceptance checklist in the intended environment with realistic, authorized test data. |

No monthly savings or production capacity claim is made. This increment adds no paid service. Maintenance telemetry is one row with two writes per active minute (about 2,880 writes/day), plus one read when an admin requests status. Sampling is configured at 10%; provider and platform usage still follow the account's actual plan.

## Research and design references

- [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) — configuration-controlled schedules and propagation behavior.
- [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/) — assets, worker-first routes, bindings and observability; exact fields were also checked against the installed Wrangler schema.
- [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) — sampled operational logging. Query strings are redacted and automatic invocation logs disabled to reduce OAuth URL exposure.
- [Playwright CI](https://playwright.dev/docs/ci) and [accessibility testing](https://playwright.dev/docs/accessibility-testing) — pinned browser tooling and axe checks, with explicit automated-testing limits.
- [Paddle acceptable-use guidance](https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle) — marketplace and stored-value restrictions require explicit provider fit for this product. No attempt was made to disguise its real-host service or funds flow.
