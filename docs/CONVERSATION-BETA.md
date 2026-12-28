# Stay a Sec · Conversation beta

## What the product is testing

A guest might want to laugh after work, tell a story without getting advice or play for a few minutes. The host should be able to respond to that preference immediately. A first-time visitor should also be able to try the interaction when there is no host to book. The beta still uses simulated calls and funds. The anonymous sample cannot book or impersonate a person.

## Research translated into product choices

| Observation | Design decision | What remains to test |
| --- | --- | --- |
| [Sprecher and colleagues](https://www.sciencedirect.com/science/article/pii/S002210311300070X) found greater enjoyment and closeness in an initial interaction with reciprocal turns than with long one-sided turns. | Each participant gets a choice on the same lighthearted prompt. Both choices appear together. Either participant can skip. | The study involved disclosure between people. Test whether two simple choices make a first minute easier. |
| [Huang and colleagues](https://pubmed.ncbi.nlm.nih.gov/28447835/) linked follow-up questions with responsiveness in conversation. | Each paired result includes one open follow-up, with no pressure to keep answering. | Ask guests whether it felt natural. Avoid measuring host quality by question count. |
| [Itzchakov and colleagues](https://journals.sagepub.com/doi/10.1177/01461672221100369) studied listening, autonomy and connection in five experiments involving rejection disclosures. | A guest in Hear Me Out can request quiet listening, one follow-up or a new topic. Hosts see a short practical suggestion. | The app makes no claim of therapeutic benefit. Test whether hosts honor cues, including clearing a cue. |
| [StoryCorps conversation guidance](https://storycorps.org/participate/tips-for-a-great-conversation/) offers a useful reference for preparing a conversation. | Offer an optional first prompt and let people return to ordinary conversation. No recording is needed. | Ask people whether the sample made the service easier to understand and whether the simulated status was clear. |

The interaction designs are hypotheses. The cited studies did not evaluate this app. No third-party scripts, question banks, recordings or new packages were added.

## Try it

- Open [the beta](https://human-connection-staging.kudeshiakudeshia.workers.dev/beta). Try Laugh, Talk and Play before signing in. Samples are browser state only, clear on reload and need no account or wallet. When a format has no host languages or a chosen language is unavailable the booking form also offers a solo starter.
- In an invited simulated booking with both participants connected, select **Would you rather…** in Make Me Laugh or **Three clues, one place** in Distract Me. Make a pick on each device. Compare choices, then try the follow-up or skip. Return to ordinary conversation at any time.
- In Hear Me Out, the guest can choose **Just listen**, **Ask me more** or **Switch topics**, then clear the cue. Confirm the host sees the change. A cue communicates a preference. The app cannot confirm the host has seen it.
- A separate staff member can view **Operations → Service health** with recent MFA. The Daily entry shows a point-in-time metadata check. It cannot certify actual room delivery, audio, video, billing, or human safety coverage.

## Operations and privacy

Apply [migration 22](../db/marketplace-turns.sql) and [migration 23](../db/marketplace-provider-check.sql) in [order](../db/marketplace-migrations.mjs) following the [invitation release](PRIVATE-BETA.md). Both add isolated tables. Keep production, real calls and guest links off. Restore the preceding invitation-only Worker if this release must be rolled back. Leave additive schema objects in place.

Paired interactions reuse the activity polling endpoint. Only fixed option indexes are accepted. Participant access, active presence, blocks, invitation state and the current card revision are checked server-side. No answer text or answer history is added to analytics or activity events. One short-lived row per booking holds the current choices. The application stops displaying them on disconnect or end. They may reappear if reconnected within five minutes. After five minutes without updates the choices expire. Scheduled cleanup removes up to 100 expired rows per minute. Backups can retain historical data under the database provider’s retention policy.

The operator can turn on `MARKETPLACE_CHECK_DAILY` only in the isolated staging profile. The scheduled job claims one check per release, with recovery of an interrupted claim. Only timeouts, connection failures or server errors get one immediate retry. Authentication failures and rate limits stop the check. It uses the existing Daily binding for a read-only [webhook listing](https://docs.daily.co/openapi.json), accepts no user-supplied target and rejects redirects. It checks only the exact app callback and [attendance event configuration](https://docs.daily.co/reference/rest-api/webhooks). Only a result code, release identifier and timestamp are saved. No room is created. A matching result still needs an independently confirmed test delivery and authorized two-participant rehearsal.

## Reading the Daily check

- `NO_WEBHOOK` means that the credential worked and the returned list was empty. Confirm this is the dedicated project account before registering a callback. A registration sends [a signed verification request](https://docs.daily.co/reference/rest-api/webhooks) and subscribes to ongoing events. The automatic check never makes that change.
- `OTHER_CALLBACK` and `DUPLICATE` mean the exact staging destination was absent or repeated. Never replace another application’s hook. `EVENTS` and `EXTRA_EVENTS` indicate that the event scope needs review. Limit the subscription to `participant.joined` and `participant.left`.
- `MATCHED` describes configuration only. Keep real rooms off until the callback can verify a signed delivery and a separate two-person test has been authorized. A successful maintenance cycle alone says nothing about provider readiness.

## Evidence and open questions

The pinned Workers runtime requires [fetch_redirect_error](https://developers.cloudflare.com/workers/runtime-apis/request/) for requests that block provider redirects. Without it, the compiled read-only check failed before any network call. The release validator checks the compatibility setting and the Worker test expects a single successful GET using a synthetic provider.

- Node 24, 356 tests, lint, types, builds, dependency audit and the compiled Worker rehearsal. The local rehearsal used synthetic identities and private test media. It exercised reservation, two participants, hidden choices, an unrelated staff denial and session end.
- The Playwright harness uses two independent browser contexts backed by one disposable D1-compatible store. It checks choice visibility, guest-only control, clearing, scrolling and automated accessibility. Local fixture evidence does not establish hosted provider acceptance.
- Before inviting real users, test sign-in recovery, MFA enrollment, private media and report escalation with separate accounts. Staff the safety queue, confirm the sender and mailbox, approve the policy and retention defaults, and run device and assistive technology checks.
- For the first moderated test, ask five invited adults to find a way to participate without an available host. Count successful starts, accidental booking attempts, recognition of simulated status and whether both people can end an activity. Treat any perceived charge or unhonored stop request as a reason to pause expansion. Collect feedback voluntarily and avoid saving conversation content.
