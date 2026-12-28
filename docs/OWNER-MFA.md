# Stay a Sec · Staff Google Authenticator

## First phone

1. Open [staff sign-in](https://human-connection-staging.kudeshiakudeshia.workers.dev/admin/login) in the US. Use your assigned email and password. If needed, choose **Sign up**, create a password, verify the email and return to staff sign-in. Google social login cannot claim the owner role.
2. Open the private setup file on the operator's computer. Enter its code on the staff page within seven days of issue. The verification window after password sign-in lasts five minutes. A new sign-in replaces an unfinished challenge.
3. Open Google Authenticator, tap **+** and scan the QR code. On one device, choose **Can’t scan the code?** and enter the key as a time-based account. Only use this on the official site. Keep the code, QR image, manual key and recovery codes out of chat, screenshots, tickets and logs.
4. Submit the current six digits. Save the six single-use recovery codes in a secure password manager independent of the phone. Delete the local activation file after pairing. Finish the first-visit eligibility confirmations yourself.
5. To check real enrollment, sign out, wait for a fresh code and sign back in. Verify the staff queue and **Operations → Service health**. A deployment or a working password alone cannot prove this step.

## If the QR code never appears

- **Verify your email** means the signed login still reports an unverified address. Open the [Auth0 verification email](https://auth0.com/docs/manage-users/user-accounts/verify-emails), check spam if necessary, and start a fresh staff sign-in. A successful password exchange alone does not grant access.
- **Use your staff account** means the login did not meet the account or fresh authentication checks. Use the assigned address with the app password. [Auth0 treats Google and password sign-ins as separate identities](https://auth0.com/docs/manage-users/user-accounts/user-account-linking), even when the email matches. Check the password identity in the tenant configured for the staging app.
- Before correcting a reservation, confirm the intended address with the operator and check both `mp_beta_access` for the owner and `mp_owner_mfa` for any pending or paired device. If either exists, stop and use the recovery process. For an unused reservation, deploy the new address and its matching private binding together. The old setup code cannot be reused. Keep both the address and setup code out of version control.

## Recovery

With the password and a saved recovery code, select **Lost access to your phone?**. Starting replacement consumes one recovery code. Pair the new phone and confirm a fresh six-digit code. The old phone remains active until confirmation. Confirmation changes the session generation and invalidates all prior codes and owner sessions. Canceled setup never grants access. Use a different recovery code if interrupted.

If all recovery codes are lost, require independent operator identity verification before reissuing the dedicated Worker binding. Secure the account and revoke compromised devices first. A new binding invalidates existing authenticator sessions. The pinned identity remains required. Do not clear the owner row, grant database roles, accept a client-provided MFA flag or allow password-only access.

## Architecture and cost

The native Auth0 login supplies verified email, subject and fresh authentication time with PKCE, nonce and state checks. Only the configured owner gets a short-lived, encrypted, purpose-specific HttpOnly challenge cookie. Pending sign-ins cannot use the marketplace API. Even an Auth0 MFA claim alone cannot create an owner session in this mode.

The server renders the QR code without external requests. [Google's URI format](https://github.com/google/google-authenticator/wiki/Key-Uri-Format) and [OTPAuth](https://github.com/hectorm/otpauth) use six digits, SHA-1 and 30-second periods for compatibility. The verifier allows one adjacent period on either side. A conditional D1 write rejects reused or older steps and concurrent submissions. Six attempts per five-minute window apply across restarted challenges. A new device requires its own verification. Owner sessions expire after ten minutes or earlier if the identity expires. Follow [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238.html) and [OWASP's MFA guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html). Authenticator codes can still be phished. Keep the account password and device independent.

The app uses a dedicated Worker secret for authenticated encryption of the pending and paired keys, separate from the session secret. D1 stores ciphertext, hashed identifiers and recovery codes, a replay counter and challenge state. Revoking the owner removes factor rows. Expired pending material is pruned by maintenance. Database backups follow provider retention. There is no new MFA license or SMS charge. Existing Cloudflare and Auth0 quotas apply.

## Authorized staging release

- Apply [migration 24](../db/marketplace-owner-mfa.sql) after the other migrations. Verify the recovery bookmark and owner status first. Keep the isolation, payment and media restrictions unchanged.
- On first provisioning only, prepare a private config with `MARKETPLACE_STAFF_MFA=totp`. Run `node scripts/prepare-owner-mfa.mjs <private-config> <private-temp-dir> <new-ticket-dir>` on the trusted operator device. Use a mode 0700 temporary directory and an ignored private ticket directory outside published assets. The script refuses to overwrite a ticket directory.
- Check the combined secret-name inventory and candidate with `scripts/check-staging-release.mjs`. Supply the temporary binding.json through [Wrangler’s encrypted secret upload](https://developers.cloudflare.com/workers/configuration/secrets/) on the initial deploy. Preserve existing bindings. Dispose of the temporary binding file immediately, including on failure. Never commit, display, log or pass a key as a command-line argument.
- For normal updates, retain the flag and the existing encrypted `MARKETPLACE_OWNER_MFA` binding. Do not rerun provisioning. If the setup code expires before enrollment, verify there is no enrolled owner before issuing a replacement. In an incident, close staff access and restore only a release enforcing equivalent MFA.
- Run `npm test` and `npm run test:worker -- <synthetic-video>`. The compiled rehearsal uses synthetic OIDC and a private D1 database. Optionally set `TEST_QR_DECODER` to the local entrypoint of an audited jsQR installation to decode the rendered fixture in memory. Never test with real recovery codes.
