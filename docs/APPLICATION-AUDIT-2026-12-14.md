# Stay a Sec — application audit and implementation

Reviewed December 14, 2026. This is the first application-audit pass. The [complete prompt follow-up](AUTONOMOUS-PROMPT-COMPLIANCE-2026-12-14.md) supersedes its totals with 318 passing tests, additional queue and privacy fixes, and the complete 14-section requirements matrix. Counts and results below remain the first-pass evidence.

## Release decision

**The audit fixes pass local verification. The product is not ready for a paid production launch.** This work did not push commits, deploy a Worker, change remote data, expose the media bucket, charge a card, or send customer messages.

- The [public demo](https://gauravkudeshia.github.io/human-connection/) is a fictional, browser-local experience, reachable without sign-in.
- The [account application](https://human-connection-staging.kudeshiakudeshia.workers.dev/beta) is a separate staging system. Its account, host and staff features require managed identity and permissions. A public link cannot grant staff permissions.
- Local changes repair the staging root and legacy sign-in link, recover failed workspace loads, keep new refunds visible, reduce discovery queries, improve host/language states, fix initial keyboard focus and update vulnerable dependencies.
- The full suite passes **314 tests**, up from **303** at the clean baseline. The separate prototype HTTP lifecycle test also passes. Lint, TypeScript, a fresh dependency install, the Worker build and Pages build pass.
- Three complete browser-demo journeys and four workspace-entry failure scenarios pass in Chrome. These are local checks, not evidence of a live payment or Daily call.

## Baseline, scope and acceptance criteria

The audited checkout is `feature/v3-pricing-wallet`, based on local commit `5de6645`. The initial working tree already contained changes in `app/beta/beta-app.jsx` and `app/beta/beta.css`; those were preserved. No applicable `AGENTS.md` was found. The public GitHub main SHA observed during discovery was `a8d8cac2c7772df3a939f2285794d9534fb361b8`; this audit is not a statement that the new work is on that branch.

The architecture is React/Vinext on Cloudflare Workers, normalized D1 marketplace storage, private R2 host media, OIDC/Auth0 account sessions, a Stripe sandbox payment adapter and a gated Daily test adapter. The static Pages build has its own browser-local transport. There are 19 ordered marketplace migrations. The business remains short, platonic conversation and entertainment with real hosts; no dating, clinical treatment, AI host or random stranger-chat feature was added.

| Acceptance criterion | Evidence and outcome |
| --- | --- |
| A visitor can reach the fictional demo without account creation | Public Pages returned HTTP 200. Locally built staging `/` and `/signin-with-chatgpt` now return a fixed 302 to Pages. |
| Account and staff routes retain authentication boundaries | Redirect tests leave managed auth/API/workspace routes untouched. Local `/beta`, `/login`, `/host/login`, `/admin/login` return 200; disabled marketplace API returns 503. |
| Transient identity failures offer recovery | Chrome fixtures cover session 503, profile 503, malformed profile, and expired profile session; all four pass. |
| Refund work remains discoverable beyond 100 records | A 103-record regression checks open/approved priority, page boundaries, invalid pagination and finance/MFA denial. |
| Discovery avoids a database request count proportional to returned hosts | The integrated fixture records 13 queries for both one and eleven profiles, preserving blocking, private-note exclusion, reviewed media, rate and review semantics. |
| Existing local behavior survives | All 303 original tests plus 11 added regressions pass; separate HTTP lifecycle and browser journeys pass. |
| Findings, source, checks and limits are reproducible | Commands below, two reusable browser scripts, read-only CI workflow and current documentation are included. |

## Findings fixed

Severity refers to the actual product impact. The dependency advisory rating is distinguished from demonstrated runtime exposure.

| Priority | Finding | Implemented result |
| --- | --- | --- |
| High | The shared Worker root entered a Sites-only sign-in flow; its `/signin-with-chatgpt` URL returned 404. | In staging only, GET/HEAD of those two paths redirect to the canonical public demo. Query parameters are not forwarded, the destination is fixed, and the response is non-cacheable with no referrer. Customer/guest fallback links use the same URL. |
| High | A failed session/profile read could leave the workspace opening indefinitely or render an unusable state. | A visible retry panel handles service errors and invalid profiles; expired sessions return to sign-in. Profile polling waits for a valid profile. |
| High | The finance queue read only the oldest 100 refunds, allowing resolved history to hide new requests. | Open/approved cases sort first with stable ID ordering; validated pagination and queue navigation expose history. Finance/admin role and recent MFA checks remain. MFA renewal returns to the staff workspace. |
| High for availability | Discovery performed separate statistics, review, certification, photo and rate lookups for every host. The investigated eleven-host wallet fixture used 83 database queries. | Set-based queries reduce the same fixture to 13 queries (about 84% fewer). The count stays constant between one and eleven hosts. Only the newest approved introduction and photo are returned; unreviewed media and private feedback remain excluded. This is query-count evidence, not a hosted latency or billing benchmark. |
| Medium; one upstream critical advisory | The original dependency audit reported seven affected package entries: one critical, four high, one moderate and one low, including transitive toolchain findings. | Updated compatible Cloudflare tooling, workers types and the minimatch override; the fresh lockfile/install scan reports zero known advisories. The critical cross-spawn issue concerned Windows development tooling; a live exploit of this Worker was not demonstrated. |
| Medium | Applicants polled bookings and earnings they could not yet use; a draft load failure lacked a clear immediate retry. | New applicants read application/draft data, avoiding three unnecessary resource polls per cycle. Approved hosts retain bookings/earnings. Draft/application retry and introduction-refresh errors are visible. Submitted applicants still fetch their media review status. |
| Medium | An empty language selector looked broken and did not explain recovery. | Empty supply explicitly says no languages are available and offers the other call format, using the normal server lookup. Loading, failed lookup, offline hosts and empty supply remain distinct; no language or host is fabricated. |
| Medium | Initial programmatic focus skipped the first keyboard skip link on both entry surfaces. | Initial load preserves normal tab order; navigation still focuses the main content. Browser regression reproduced the problem before the fix, then passed. Modal Escape also restores focus in the demo. |
| Low | Staging customer/host entry pages could be indexed as public product pages. | Added `noindex, nofollow` metadata. This is a search directive, not access control. |
| Medium | There was no checked-in continuous verification workflow. | Added a read-only, SHA-pinned GitHub Actions workflow for clean install, advisory scan, tests, lint, types and both builds. It has no deployment step or credentials. Its first GitHub execution remains pending publication. |

## Areas reviewed and remaining work

| Area | Current evidence | Remaining limitation / priority |
| --- | --- | --- |
| Product and customer journey | Three experiences, three style choices including Surprise Me, optional preferences, matching, scheduling, receipts, feedback, rebooking and the simulated seven-day guarantee have local service coverage. Browser demo includes review, tip and full refund. | **High:** prove the genuine host supply, service quality and willingness to pay with consented pilot participants. Local fictional sessions are not market validation. |
| Authentication and authorization | OIDC/PKCE, session revocation, role/object checks, CSRF, MFA and denied requests are exercised by fixtures. Entry failures now recover. | **High:** independently hosted customer/host/staff sign-up, recovery, MFA, revocation and multi-device checks remain unverified in this audit. |
| Payments and wallet | Integer accounting, quote freezing, idempotency, refund compensation and wallet guarantees pass the local tests. | **High, launch blocker:** no Paddle adapter or approved live merchant/wallet/payout model. Stripe integration is sandbox-only. Do not enable live money by changing a flag. |
| Video/audio and guests | The Daily test adapter and signed attendance logic have fixture coverage; the adapter limits private rooms to two participants. | **High, launch blocker:** real two-person calls, devices, reconnects and provider callbacks need hosted rehearsal. Three-person guest media is not implemented; invitation preview is not a real third-participant call. |
| Host applications and media | Applicant details use D1; media uses private R2 with role-checked review, approved media selection, captions and upload/privacy tests. | **High:** actual host vetting, moderation, upload/playback on real devices and staffed review need operational evidence. Identity eligibility in fixtures is not genuine verification. |
| Database integrity | All 19 migrations applied to a disposable local D1 instance. `quick_check` returned `ok`; `foreign_key_check` returned no violations. SQLite integration fixtures exercise concurrency, ownership and compensation with records. | **High:** hosted migration inventory, contention/load, backup/restore and recovery objectives remain unverified. An empty migrated database check is not a data-rich restore drill. No schema changes were needed for these fixes. |
| Safety, privacy and monitoring | Scoped queues, reporting/blocking, structured request logs, outbox/retry, retention holds and account-erasure boundaries have local tests. Private storage and disabled destructive defaults remain. | **High:** named safety/finance coverage, actual alert receipt and reviewed retention settings remain required. The ignored local staging config has no cron trigger; reconcile it with actual remote state before the next deployment. Do not assume the example cron is already deployed. |
| Frontend and accessibility | Desktop and 390/320 px demo journeys fit without document overflow. Keyboard entry, modal recovery, error states and approved-host polling were checked. | **Medium:** physical devices, Safari/Firefox, screen readers and actual microphone/camera permission denial remain outside this pass. Chrome mobile emulation is not an iPhone test. |
| Performance and cost | Discovery query count reduced from 83 to 13 in the measured fixture; new applicants avoid unnecessary polls. No paid service or new product SDK was added. | **Medium:** public single-file demo is 1,464,204 bytes (906,655 gzip bytes measured locally). Embedded assets preserve offline opening but limit cache reuse. Real network LCP, p95 latency, concurrent load and monthly savings are not measured. |
| SEO and presentation | Stay a Sec branding, descriptive metadata, canonical URL, policy/pricing previews, established colors and imagery are preserved. Staging is marked noindex. | **Medium:** demo content is rendered by JavaScript and lacks a dedicated social-preview image. Production domain, server-rendered marketing content and actual search performance remain future release work. |
| Dependencies and deployment | Fresh official Node/npm install and both optimized builds pass; advisory scan is clean; CI is prepared. | **High:** generated `dist/server/wrangler.json` is a generic demo config with placeholder DB and lacks marketplace bindings. The ignored marketplace config is staging, not production. No public deployment happened here. |
| Documentation and maintainability | Added repeatable browser scripts and this current evidence; updated README, QA and readiness links. Core service patterns and existing user changes were preserved. | **Low:** older reports retain historical counts and deployment states. Use this report for the current local result and verify remote state separately. |

## Verification record

Commands ran in a temporary copy of the tracked source plus the complete working diff. Installed dependencies were fresh, not the original workspace's shared `node_modules` symlink. Runtime was official Node **24.24.0**, whose downloaded archive SHA-256 was verified. Browser was installed Chrome **158.0.8127.108**, launched with a temporary profile and Chromium sandbox enabled.

| Command / check | Actual result |
| --- | --- |
| Clean HEAD baseline: `npm test` | 303 passed; 0 failures/skips. |
| Baseline lint, TypeScript, Pages build | Passed. |
| Initial baseline Worker build with the bundled desktop Node | Failed because macOS rejected a native Rolldown module with a different signing Team ID. Repeating under official Node passed; no security protection was disabled. |
| `npm ci` with the patched lockfile | Passed; 684 packages installed in the clean validation directory. All lockfile resolved URLs point to `registry.npmjs.org`. |
| `npm audit --json` | 0 vulnerabilities in the patched dependency tree. Original scan: 7 affected package entries. This is advisory-database coverage, not proof of absence of vulnerabilities. |
| Final `npm test` | **314 passed, 0 failed, 0 skipped.** |
| `npm run lint` | Passed. |
| `node node_modules/typescript/bin/tsc --noEmit --incremental false` | Passed. |
| `npm run build` | Passed. Existing Vinext/RSC route-classification, ineffective dynamic-import and plugin sourcemap warnings remain; they were not suppressed. |
| `npm run build:pages` | Passed; rebuilt the 1,430 KiB demo and pricing/policy previews. Policy source and guarantees were not changed. |
| `npm run db:marketplace:local` | All 19 migrations applied using local Wrangler D1 only. |
| Local D1 `PRAGMA quick_check; PRAGMA foreign_key_check;` | `ok`, no foreign-key violations. `integrity_check` was rejected by D1 as unsupported; replaced with its documented supported check. |
| `TEST_BASE_URL=http://127.0.0.1:4193 npm run test:http` | **1 passed** against a disposable development simulator: auth, CSRF, malformed/oversized input, atomic reservation, idempotency, financial lifecycle, privacy and persistence. |
| `node scripts/verify-public-demo.mjs` | **3 full journeys passed**, at 1440×900, 390×844 and 320×700. Anonymous entry → three styles/Surprise Me → matching → acceptance → simulated checkout/room → ratings → $5 tip → full base/tip refund → host and operations previews. No app API calls, page errors or document overflow observed. Desktop first Tab reaches the skip link; closing receipt restores focus. |
| `node scripts/verify-beta-entry.mjs` | **4 cases passed:** session 503 retry, profile 503 retry, malformed profile retry, expired profile session to sign-in. Skip-link regression also passed. Uses real React components with explicit fictional HTTP responses. |
| Built Worker local HTTP checks | `/` and legacy sign-in 302 to the fixed Pages URL; four account/workspace pages 200; session endpoint 200; disabled marketplace 503. Actual compiled Worker/assets were used, not just the redirect helper. |
| Workflow YAML and `git diff --check` | Passed. Workflow has not run on GitHub yet. |

Browser scripts use optional local Playwright tooling. They do not require Playwright in the deployed application. Run after building Pages and starting `npm run preview:pages`:

```sh
# Use an installed Playwright package, or set PLAYWRIGHT_MODULE to its absolute module path.
node scripts/verify-public-demo.mjs
node scripts/verify-beta-entry.mjs
```

`TEST_BASE_URL` overrides the demo URL; `BROWSER_CHANNEL` selects an installed channel (default `chrome`); `BROWSER_SCREENSHOTS` optionally saves demo screenshots. The beta script serves its own explicitly intercepted fixture responses. The separate `test:http` resets fictional data and must only target a disposable local server.

## Research and decisions

- **Keep the public demo separate from account APIs.** GitHub Pages is static hosting; it cannot execute the Worker backend. A fixed staging redirect resolves the observed 404 without changing OIDC, exposing user data, or pretending the demo is production. Cloudflare can serve assets before Worker code, so the compiled routing behavior was tested directly. [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) · [Cloudflare asset routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/)
- **Optimize database shape before changing hosting.** D1 imposes per-invocation query limits; the eleven-host baseline could exceed the free-tier limit. Set-based aggregation preserves current infrastructure and avoids per-host calls. JSON binding avoids a large list of SQL parameters. Hosted execution time and cost still need measurement. [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) · [Supported SQL/PRAGMA checks](https://developers.cloudflare.com/d1/sql-api/sql-statements/)
- **Patch compatible dependencies rather than rewrite working application code.** The selected updates pass clean install, type, lint, tests and both builds. Advisories driving the update: [cross-spawn](https://github.com/advisories/GHSA-w3gc-668g-rf8f), [ws](https://github.com/advisories/GHSA-37g9-w4hg-h9qr), [minimatch](https://github.com/advisories/GHSA-3924-r96c-gp9w), [terser](https://github.com/advisories/GHSA-6jpm-p5cq-9q44). This is not a complete transitive-license audit; no replacement product integration was introduced.
- **Use predictable recovery and visible status.** Keep loading, empty supply, temporary failure and expired identity separate. Automated mobile reflow and keyboard checks support these changes; they do not claim complete WCAG conformance. [W3C status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) · [W3C reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)
- **Protect source verification without granting deployment permissions.** Actions use pinned commit SHAs, read-only repository permission, no stored checkout credentials and no deployment job. [GitHub Actions security guidance](https://docs.github.com/en/actions/reference/security/secure-use)
- **Do not build live payments around an unapproved classification.** Paddle's published restrictions intersect human-service marketplaces and stored value. Written approval of the actual service/funds flow is still needed. Stripe Connect is a possible alternative architecture to evaluate if Paddle declines, not an approved switch or an eligibility guarantee. [Paddle acceptable use](https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle) · [Stripe Connect](https://docs.stripe.com/connect)

## Files and continuation

- Entry/recovery: `worker/index.ts`, `lib/public-demo.mjs`, `lib/presentation.mjs`, `app/beta/beta-app.jsx`, `app/beta/beta.css`, `app/beta/guest/guest-preview.jsx`.
- UX/accessibility/metadata: `app/connection-app.jsx`, `app/beta/beta-panels.jsx`, `app/beta/page.jsx`, `app/become-a-host/page.jsx`, rebuilt `docs/index.html`.
- Finance/discovery: `lib/marketplace/store.mjs`, `http-handlers.mjs`, `experience.mjs`, `reviews.mjs`, `pricing-tiers.mjs`.
- Verification/tooling: `package.json`, `package-lock.json`, `.github/workflows/verify.yml`, five marketplace regression files, `scripts/verify-public-demo.mjs`, `scripts/verify-beta-entry.mjs`.
- Continuity: this report and current links in README, QA, readiness and the previous current audit.

The final review checked the whole source diff, authorization preservation, fixed redirect destination, returned profile fields, refund query ordering, role-specific polling and source/build consistency. The review also found the second initial-focus issue and fixed/retested it. No test was weakened to obtain a passing result.

Next work depends on three distinct decisions/evidence sets:

1. **Publish the audited staging changes:** reconcile with current GitHub main, review the ignored deployment config against remote bindings/variables/cron, restore valid Cloudflare access if needed, then release the reviewed artifact and repeat hosted entry checks. This audit did not perform that release.
2. **Finish the real service model:** obtain the processor's decision; settle merchant, customer balance, refunds, tax, host compensation and bank-payout responsibilities. Implement that approved production adapter and configuration rather than removing existing staging gates.
3. **Prove operation with people:** verified test hosts and independent customer/host/staff accounts, actual Daily devices, provider transactions/refunds, notifications, privacy/restore drills, and named safety/finance ownership. Policies are still published as drafts; legal effectiveness and operating commitments cannot be established by a passing build.

The user's essential involvement is the provider/business decision, approved operating policies and genuine host/operator participation. Engineering fixes and local verification above are complete; these external launch requirements remain open.
