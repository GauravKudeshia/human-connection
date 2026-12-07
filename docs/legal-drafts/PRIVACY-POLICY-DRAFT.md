# Stay a Sec Privacy Policy

> **DRAFT — NOT EFFECTIVE. Public preview for review; do not rely on this as an effective notice until data flows, provider contracts, locations, rights processes, and retention periods have been verified.** Prepared December 1, 2026.

**Data controller/operator:** InsightBridge Ventures LLC, 6545 Market Ave. North, STE 100, Canton, OH 44721, USA
**Privacy contact:** admin@insightbridge.app · 234-282-9936
**Support contact:** admin@insightbridge.app · 234-282-9936
**Effective date:** [Date after review]

## 1. What this notice covers

This notice is for the Stay a Sec website, the public interactive preview, and the separate authenticated marketplace beta or later live product. The public preview and authenticated beta do not process data in the same way; the sections below distinguish them. The operator and contact details above were supplied by InsightBridge Ventures LLC; the operational details below must still be verified before this notice becomes effective.

Stay a Sec is designed for adults 18 and older seeking platonic entertainment and conversation with a host. It is not a dating, therapy, medical, or crisis service. Please do not include health or other highly sensitive information in profiles, games, support messages, or safety reports unless it is necessary to report a safety issue.

## 2. Information we handle

Depending on which product features are enabled, we may handle:

- **Sign-in and account information:** a verified identity-provider subject/reference, display name, role, account status, sign-in/session and security events. The current marketplace schema stores a provider subject reference and display name; the identity provider validates a verified email claim during authentication, but the app schema does not store the email address as an account field. The identity provider separately handles its own account information. The staging beta also stores an adult and U.S. eligibility attestation, the policy version, and the time it was accepted. This customer flow does not collect a date of birth or independently verify age or physical location.
- **Host profile and application information:** display name, biography, conversation styles, formats, spoken languages, availability, training and approval status, verification status/reference, and payout eligibility/status. Hosts may upload a profile photo or a short introduction video plus captions or submitted text. Those profile materials can be reviewed for accessibility, safety, eligibility, and display.
- **Booking and session information:** requested host/experience, language and format, booked time window, displayed quote, reservation status, session start/end and verified presence/connection timing, and service events needed to provide the session and calculate a receipt.
- **Payment, wallet, and payout records:** if a real provider is later approved and enabled, payment method tokens or provider references, amounts, currency, refund/dispute state, tips chosen, and host compensation/payout references. The current wallet and payment interface in this checkout are simulations and do not charge a card or move real money. Paddle has been proposed as the processor, but it is not integrated or approved for this use in this checkout; the live payment arrangement remains unresolved.
- **Feedback and safety information:** ratings, private feedback, blocks, reports, report narratives, case decisions, appeals, and related audit events. A safety narrative may include sensitive information you choose to provide; limit it to what is needed to explain the concern.
- **Technical and operational information:** request status, timestamps, error/security events, service-provider call metadata, and device/browser information when needed to keep the website and live calls working. The precise access-log fields and retention are deployment-dependent and must be checked before launch.
- **Optional visitor analytics:** the beta contains a design for analytics that requires explicit opt-in. If enabled, a random pseudonymous token is used for session-level measurement; it is not linked by the analytics feature to an account, IP address, or device identifier. The token expires after 24 hours, and visitor-measurement records are deleted after 31 days. This is separate from account-linked booking and financial records. Confirm the consent, withdrawal, and production behavior before enabling it.

We do not routinely record live audio/video conversations or create transcripts of them. A host's separately uploaded introduction, captions, or submitted introduction text is profile material, not a session recording. A person may include session details in a report or support message. The video provider may process streams and technical metadata to connect and operate a call; verify that recording and transcription are disabled in every Stay a Sec environment before making the no-recording statement effective.

## 3. Public preview versus signed-in beta

The static preview uses browser `sessionStorage` for fictional, per-tab demo state. Its current transport is local to that tab and sends no business state to the application server. Anyone using the preview should use fictional information and should not submit real personal, payment, or safety details.

Opening the public website still makes network requests. GitHub Pages hosts the site and [logs visitors’ IP addresses for security](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection). The pages load their typography from Google Fonts, whose servers [receive an IP address to deliver fonts](https://fonts.googleblog.com/2022/11/your-privacy-and-google-fonts.html). These hosting and font requests are separate from the fictional booking and feedback state held in your tab. Following an external link or sending an email also uses the relevant external service.

The separate marketplace beta is designed to use an identity provider, encrypted HTTP-only sign-in cookies, server-side marketplace records, and private object storage for submitted profile media when configured. A production privacy notice must describe the actual deployed bindings and logging, not only this source-code design. The beta and live service are not equivalent to the static preview.

## 4. How we use information

We use information to:

1. authenticate accounts and secure the service;
2. review host applications and show approved profiles;
3. match customers with available eligible hosts and manage bookings;
4. provide sessions, shared activities, and receipts;
5. calculate charges, returns, tips, and host compensation only if a real payment flow is approved and enabled;
6. receive and investigate safety reports, prevent abuse, and enforce the terms;
7. answer support and privacy requests and maintain records required for disputes or law;
8. debug, protect, and improve the service; and
9. conduct optional visitor analytics only after the required consent.

We do not use session conversation content for advertising, ad targeting, or automated personality/mental-health inference. Do not enable any such use without updating this notice and obtaining any required consent.

## 5. How information is shared

We may share only the information needed with:

- **Other session participants:** the display name, approved profile information, language, format, and session details needed to meet and conduct a conversation.
- **Service providers:** the identity provider, hosting/database/storage provider, video/call provider, notification provider, and — only after approval and launch — the payment/refund provider. For the currently described beta architecture these may include Auth0, Cloudflare, and Daily. The exact legal entities, sub-processors, regions, contracts, and production configuration must be verified before this list is final. Paddle is not integrated in this checkout.
- **Authorized Stay a Sec personnel:** only staff with the role and access needed to review a host application, support request, safety case, privacy request, or financial record. Safety narratives should be restricted to safety work.
- **Authorities or others:** where disclosure is required by law or reasonably needed to protect people, investigate fraud/security incidents, or establish or defend a legal claim.
- **A successor in a business transaction:** if the business undergoes a merger, financing, reorganization, or asset transfer, subject to appropriate confidentiality and legal safeguards.

We do not sell personal information or share it for cross-context behavioral advertising in the current product design. If that practice changes, we will update this notice and provide any legally required notice and controls before the change.

## 6. Cookies, storage, and analytics

The public preview stores its fictional workflow in per-tab browser storage. The authenticated beta uses a strictly necessary encrypted session cookie to maintain sign-in. Additional cookies, pixels, software development kits, analytics, or advertising technologies must be inventoried against the deployed website before this policy is effective.

Optional visitor measurement is off unless a user expressly opts in through the beta's current consent version. Its intended retention limits are in Section 2. The product must provide a way to withdraw consent and must stop collection when consent is withdrawn; implement and verify that user control before activation.

## 7. Retention and account closure

We keep each category only for the period needed for the purposes above, applicable legal obligations, safety review, payment reconciliation, disputes, or enforcement. Account closure revokes access. It does not automatically erase every record: a limited financial, safety, audit, policy, or legal record may need to be retained or pseudonymized under an approved schedule. Provider-side deletion is a separate step.

**The retention durations have not been approved.** Before this notice becomes effective, the operator must publish actual retention periods or clear criteria for identity, account/profile data, introduction media/captions, booking and attendance records, financial/tax records, safety cases, support requests, audit/authentication logs, and backups. The internal product note currently says there is no approved legal retention schedule and privacy erasure is disabled by default. Do not replace this open item with an invented number.

## 8. Your choices and privacy rights

Depending on where you live, you may have rights to access, correct, delete, receive, or restrict certain personal information, object to some processing, withdraw consent, or appeal a decision. To make a request, contact **admin@insightbridge.app** and identify the account or data involved. We may need to verify your identity. We will respond within the time required by applicable law. Some information may be retained or redacted when necessary to protect another person, comply with law, resolve a dispute, or preserve a documented safety/financial record.

The current beta implements account closure and a reviewed, policy-gated erasure workflow; it does not yet supply a verified, complete access/correction/export workflow or provider-side erasure execution. Build and rehearse each right before promising it as an operational feature.

## 9. Children and eligibility

Stay a Sec is intended only for adults 18 or older. We do not knowingly permit a person under 18 to use a live session. If you believe someone under 18 has used the service, contact **admin@insightbridge.app** so we can investigate and take appropriate action. The process for age reports and deletion must be staffed and tested before launch.

## 10. Security and international processing

We use administrative, technical, and organizational safeguards appropriate to the product, including role-based access and protected authentication in the beta design. No website or transmission method is risk-free. The actual storage locations, access controls, backup behavior, incident notice, and provider terms must be reviewed for each enabled environment.

The service may rely on providers that process information in more than one country. **[Identify the countries/regions, legal transfer mechanism where required, operator/controller roles, and the privacy contact for each relevant market.]** Do not state that data remains only in a specific country unless the deployed architecture and provider agreements support that claim.

## 11. Changes and contact

We will display a revised effective date and provide any additional notice required by law before a material change. Questions or requests: **admin@insightbridge.app · 234-282-9936**. Operator: **InsightBridge Ventures LLC, 6545 Market Ave. North, STE 100, Canton, OH 44721, USA**.

Related drafts: [Terms of Service](TERMS-OF-SERVICE-DRAFT.md), [Refund and Cancellation Policy](REFUND-POLICY-DRAFT.md), [Community and Safety Standards](COMMUNITY-SAFETY-DRAFT.md).
