# Stay a Sec private beta verification

28 December 2026 UTC · Internal rehearsal only. The catalog, profiles, simulation wallet and conversation exercises can be checked without accepting money or connecting a Daily room. Access still requires the current US adult invitation policy. The public demo cannot sign anyone in.

## Operating changes

- The host form writes an application, interests, policy and analytics records and an audit event in one D1 batch. A trigger can increase the write count. Check the final conditional audit insertion for success. A repeated application with a new key must show a conflict while an identical idempotent retry must retain its outcome. When investigating a historical error, check the application queue before asking the person to resubmit. Never recreate records based on an error alone.
- A host can withdraw all photos or all introductions separately in **Become a host**. The host must confirm against the latest stored upload. Finish pending transfers first. A stale confirmation must be retried from the refreshed list. The operation hides all versions in that category, including older approvals. An earlier download or an already open view cannot be recalled. Publishing again requires a new submission and review. Private files and holds remain in storage until the reviewed [retention process](PRIVACY-RETENTION-OPERATIONS.md) applies.
- The deployed media schema represents a withdrawal as `REJECTED` with a null reviewer and a reserved reason. The application projects `WITHDRAWN` for the owner and excludes the media, transcript and captions from subsequent reads. A staff rejection by an identified reviewer remains distinct. Preserve the marker when exporting or migrating. Never use a failed upload as a substitute, since cleanup can delete failed files.
- A private beta review is separate from paid identity and payout verification. If the language list is empty, check **Service health** for current reviewed and certified hosts. Check accepted invitation, language, experience, format and availability before investigating a browser problem. A failed language request offers a retry. For an offline language use **Check future times**. No schedule implies no bookable slot. The style is optional. A list of immediate matches expires after 30 seconds and requires a refresh. The server rechecks availability on reservation.
- Inspect open reports even if the minute job succeeded. Safety delivery can be pending, overdue, retrying or failed. A fifth failed attempt requires investigation even on a later healthy run. A provider receipt only confirms acceptance. For any failed, missing or overdue delivery, review the safety queues directly, assign a responder and verify delivery independently. Do not close a report to make the indicator disappear. If no responder is available, pause human participation. [Operations guide](BETA-OPERATIONS-RUNBOOK.md)

## Reproducible local checks

Use Node 24 and the lockfile. Run these from the project root in an isolated checkout. Use fictional identities only. Running the Pages build rewrites generated demo files, so compare the outputs and keep public publication separate.

```sh
npm ci
npm audit --audit-level=high
npm test
npm run lint
npm exec -- tsc --noEmit --incremental false
npm run build
npm run build:pages
npm run test:browser
npm run test:worker
node scripts/verify-marketplace-capacity.mjs
```

Use the installed Chrome by default. Repeat both browser and Worker tests with `BROWSER_ENGINE=firefox` and `BROWSER_ENGINE=webkit` where those Playwright engines are installed. For actual decoder coverage provide a non-personal synthetic MP4 of at least 15 seconds as `npm run test:worker -- /absolute/path/to/test.mp4`. A trusted, locally installed jsQR module supplied through `TEST_QR_DECODER` adds an independent decode of the in-memory enrollment fixture. Neither optional check touches an owner's real authenticator. Keep staff and credential screenshots out of artifacts.

Run `TEST_BASE_URL=http://127.0.0.1:42371 npm run test:http` only against an isolated local framework process on that port with a fresh demo database initialized from the demo Drizzle schema. This test writes demo transactions. Never point it at a remote target.

The capacity script has no network target. It validates bounded result sets, access-scoped responses, a rate limit, foreign keys and integrity. It measures a warmed SQLite fixture at one and sixteen outstanding reads. It excludes TLS, Auth0, hosted D1, Worker startup, media bandwidth and call performance. Review endpoint percentiles, D1 row reads, error rates and saturation separately before expanding the cohort.

## Release, rollback and evidence

1. Require a reviewed SHA, passing checks, a recovery point and an isolated target with the expected prior version. Confirm the staging validator, dry run, Auth0 origin, owner MFA, invitation-only access, private R2, D1, retained encrypted bindings, simulation mode and disabled guest and live provider operations. No schema change is required for this update.
2. After an authorized staging deployment run `npm run check:deployment -- <staging-origin> <full-release-sha> --auth-start` from the US. Require all checks, including seven unsigned resource denials, three sign-in redirects and the exact release. This starts login but never supplies credentials. Verify a later successful maintenance interval and the provider status for that SHA. An empty inbox, a running job or a redirect cannot certify human response, callback completion or attendance.
3. Before real use require named host and guest testers, reviewer independence, actual device accessibility, scoped media playback and withdrawal, a confirmed safety response, a private Daily event rehearsal and a hosted recovery exercise. Confirm retention and off-platform erasure responsibilities. Keep live calls, charges and transfers disabled until separately approved.
4. If a release regresses, close admission first. Use a forward repair or an equivalent restricted build with the invitation, TOTP **and withdrawal** guards. Older builds can expose withdrawn records to staff or their uploader. Never restore a previous version blindly or restore the database to fix a code error. Preserve holds and reconcile any withdrawals or erasures after a recovery point before reopening. A D1 bookmark cannot restore R2 objects. Recheck all gates before resuming.

[Owner MFA](OWNER-MFA.md) · [Private access](PRIVATE-BETA.md) · [Staff console](STAFF-CONSOLE.md) · [D1 recovery](https://developers.cloudflare.com/d1/reference/time-travel/) · [SQLite change counts](https://sqlite.org/c3ref/total_changes.html)
