# Stay a Sec staff operations

Use the [private beta sign-in process](OWNER-MFA.md). The conditional navigation reflects current roles. The API checks the actor and recent MFA on every privileged read and decision. The public Pages preview never supplies a staff session.

## Start a shift

1. Check the staff session end time. A fresh sign-in is required after expiry. Avoid opening a lengthy decision just before the session ends.
2. Check open safety cases first. Urgent is a subset of open cases. Open **Operational alerts** separately for guest follow-up and reconciliation. The four counters do not cover every queue.
3. Select a count to open its full queue. Use **Find a section** in the sidebar or **Browse sections** on a phone. **Refresh** requests fresh counts and the visible queue. Counts can differ from page length because lists include history and refresh independently.
4. Use **Service health** to inspect configuration, maintenance and outstanding checks. A configured integration does not prove end-to-end delivery. A green Authenticator status applies only to the configured owner.
5. Customer care, media moderation, account decisions and appeals require human review. Record a specific, minimal reason. Verify the target and impact before confirming an account change. Never put identity documents, codes or raw conversation details in notes.

## Access and data contracts

| Role | Views and limits |
|---|---|
| Host reviewer | Applications, introductions, photos, host appeals, pending and published written reviews |
| Safety | Open and closed cases, guest test reports, relevant accounts and safety alerts. Suspension requires an assigned open case. |
| Finance | Refunds, payment exceptions, role-scoped alerts, test transfers and, when enabled, wallet accounting |
| Administrator | The above plus bookings, host availability, privacy, analytics, health, beta invitations when enabled, and the wallet pricing queues when enabled |

The GET resource `operations-summary` returns only permitted aggregate fields and a server timestamp. The count value 101 means more than 100. No names, identifiers, report text, payment values or email addresses are returned. The query uses fixed predicates and one SQL statement after authorization. The cap limits matches, but sparse tables can still require scans. Check rows read and query plans before adding indexes. The account flags `is_self` and `can_change_status` guide the interface. The mutation still rechecks authorization and state.

Reports include both dates in UTC. Older windows end at midnight following the selected day. For today the client omits the upper bound so the server uses its clock. The longest selection is 366 days. Simulated call counts and shared time are a booking cohort, including later updates and guarantee claims. They do not measure provider transactions or recognized revenue. Use wallet accounting for the simulated ledger.

Dashboard reads stop in background tabs and resume when visible. Active safety, guest report and alert views refresh every eight seconds, routine queues every 30 seconds, and summaries, health, accounting and analytics every 60 seconds. Data is cleared on failed staff reads. Failed sign-in checks and permission errors must be resolved before retrying. A support request can include the displayed request reference, approximate UTC time and section name. Never copy cookies, codes or review contents.

## Verify and maintain

Run `npm test`, `npm run lint`, `npm exec -- tsc --noEmit --incremental false`, `npm run build`, `npm run build:pages`, `npm run test:browser` and `npm run test:worker -- <synthetic-video>`. Set `BROWSER_ENGINE` to chromium, firefox or webkit with the matching installed browser. The compiled fixture checks all 22 staff resources with owner MFA and unsigned requests. It uses fictional identities and temporary data. A physical Safari and assistive technology pass remain separate.

Deploy only through the private staging procedure. Preserve the owner identity and existing encrypted MFA binding, D1, private R2, disabled live rooms, and simulated payments. This update requires no migration. Run the release validator and smoke checks, verify staff login, Analytics and refresh, then monitor request errors, D1 rows read and maintenance freshness. Roll back to the previous verified MFA-enforcing Worker version on regression. Do not reissue setup material for an ordinary release.
