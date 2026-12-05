# Signup email verification research for #239

## Existing implementation

- `back-end/routes/accounts.js` creates a registered User once, hashes the password with scrypt, generates a six-digit code, and currently returns that code as `demoCode`. `/auth/verify` accepts an email and six-digit string. Signup and verify do not issue sessions. Login already refuses unverified users.
- `back-end/services/accounts.js` owns User creation and account projections. Its persistent `verify` uses a conditional User update and removes `verificationDigest`. Password reset changes only credentials and `authVersion`. It preserves verification state and must continue to do so.
- `back-end/models/user.js` already holds private, excluded `verificationDigest`. User email is uniquely indexed. The serialization transform and demo validation enumerate private fields. New verification fields must join both protections.
- `back-end/services/recoveryDelivery.js:createBrevoDelivery` sends plain text with the configured sender. It accepts a work abort signal, combines it with a ten-second timeout, rejects redirects, and hides raw provider errors. Extend its supported message kinds for signup verification rather than introducing a second provider client.
- `back-end/config.js:recoveryConfiguration` validates the existing sender settings and stable `RECOVERY_SECRET`. The same private secret can serve separate signup HMAC domains. It must not be returned or logged.
- `back-end/services/recoveryRepository.js` provides a useful pattern for short Atlas transactions serialized by a permanent control document. `back-end/models/recovery.js` shows private bounded arrays, hashed limiter identities, permanent control records, and TTL cleanup of transient limits. Keep verification limits separate from recovery limits to avoid cross-flow contention and accidental field replacement.
- `front-end/src/context/authSession.js` currently persists email and `demoCode`, requires `demoCode` before verification, and guards stale asynchronous results using request IDs and the pending-signup object. Keep those race protections while removing every code field.
- `front-end/src/pages/auth/VerifyEmail.jsx` currently only clears inputs on resend. Signup and verify copy explicitly say no email is sent. These screens need real delivery, resend and cooldown states.

## Recommended minimal persistent design

Use private verification state on the User document and one private VerificationLimit model. A separate VerificationState collection adds no needed capability here. User-bound state makes successful consumption and `emailVerified: true` one atomic update without a cross-collection transaction.

Store an active HMAC digest, expiry, wrong-attempt count and a pending request revision. Use a private nested object or an explicit private-field allowlist. Only six-digit code strings exist in the provider call and transient memory. HMAC input must separate signup from password reset, limiter identities and other uses, and bind the normalized email. Do not bind signup validity to password salt or authVersion because a legitimate password reset must preserve a valid signup code.

Keep the limiter transaction short. Admit the normalized email and direct request IP, enforce the 60-second cooldown, five sends/hour/address and bounded IP limits, and reserve a bounded shared delivery lease. Use a random pending revision on the unverified User. Perform provider work outside the transaction. Activate the new code only if that revision is still current, the User is still unverified, and the lease has not expired. On failure, clear only the matching pending revision and leave the existing active code intact. Release only the caller's lease.

Verification must check expiry in its update conditions, never rely on TTL. Correct-code consumption and wrong-attempt increments must use atomic conditions on the current digest/revision and attempts. Five incorrect attempts exhaust that active code. Successful verification removes both active and pending state so a late provider completion cannot revive it. A newer resend revision must fence any older delivery completion. Preserve enough recent digest history to avoid accidentally reissuing a still-live code during resend; the hourly send bound keeps that history small.

Limiter identities should be HMACs, not raw email or IP. Bound row counts and arrays. Remove only expired limiter rows. A permanent control row must not have an expiry. Never apply TTL to User. Verification and send capacity limits must persist across independent app instances and restart. Avoid trusting forwarded IP headers unless the server deliberately configures a trusted proxy.

## Public contracts and failure behavior

- `POST /api/auth/signup` keeps existing validated name/email/password input. It creates one unverified account and returns only its public profile plus a safe delivery status and retry delay. There is no verification code or token. A provider failure must still leave the browser in the pending-verification flow because the account exists.
- `POST /api/auth/verify` keeps `{ email, code }`. Success returns the public user and no session. Invalid, expired, exhausted or stale codes use one safe error shape. Attempt limiting also covers malformed requests before early validation can bypass the limit.
- Add `POST /api/auth/resend-verification` with `{ email }`. Unknown and already verified addresses use the same generic 202 confirmation as an eligible address. Do not recreate an account or replace a password. Safe throttle responses may include `retryAfterSeconds` for UI countdown. Missing configuration or exhausted global capacity returns a safe unavailable error with no provider details.
- A returning unverified user can reopen verification using an email and request a code. Reload retains only normalized email and public delivery/cooldown state. Confirmation and resend must not run together in the UI. Stale responses must not replace a newer pending email or session.

## Test and compatibility work

Existing account, JWT, recovery and Atlas tests read `signup.body.demoCode`. Replace that dependence with an explicitly injected synthetic verification service or captured synthetic delivery. Keep this harness test-only. Do not retain production response codes, demo-mode delivery fallback or process-memory verification as a production fallback.

Cover sender payload, signup secrecy, duplicate signup without password replacement, delivery failure after creation, real resend, cooldown across reconstruction, hourly/IP/capacity limits, expiry before cleanup, five wrong attempts, concurrent consume, old/new send ordering, verify racing delivery, failure preserving the previous code and reset preserving valid signup verification. Atlas tests must use random owned collections and clean up only those collections. Frontend tests should check real resend calls, busy states, email-only reload, recovery continuation and stale-session guards.

Inspect account projection and directory tests, seed private-field rejection and demo validation after adding User metadata. Existing seed fixtures must remain password-free and omit all verification metadata. Update `.env.example` and docs only if names or setup behavior change. Existing sender and secret can be reused without copying private values.

Use Node 20.19-compatible syntax and APIs. In particular, use Promise constructors for deferred test gates rather than `Promise.withResolvers`. No new dependency is required. All automated email must use synthetic adapters; this task does not authorize live messages.
