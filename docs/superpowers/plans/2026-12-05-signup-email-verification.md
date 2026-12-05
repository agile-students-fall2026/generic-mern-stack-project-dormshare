# Signup email verification implementation plan (#239)

Goal: send signup codes and real resends through Brevo while preserving account
privacy, persisted recovery and session behavior.

Use the contracts in `docs/design/239-signup-email-interface.md` and the matching
design spec. Keep Node 20.19 compatibility and existing dependencies. All email
checks use synthetic delivery. Do not merge or send live email.

## Backend delivery and state

- [x] Add failing tests for the new Brevo message and private verification rules.
- [x] Add private nested User verification state and VerificationLimit indexes.
- [x] Implement the transactional repository and persistent verification service.
- [x] Connect signup, verification and real resend through the service.
- [x] Replace test response-code access with explicit synthetic captured messages.
- [x] Run the backend suite and confirm all tests pass.

Files: `back-end/models/user.js`, `back-end/models/verificationLimit.js`,
`back-end/models/index.js`, `back-end/services/verificationRepository.js`,
`back-end/services/verification.js`, `back-end/services/recoveryDelivery.js`,
`back-end/services/accounts.js`, `back-end/routes/accounts.js`, `back-end/app.js`
and backend tests. Public methods and outcomes are specified in the interface.

## Browser session and verification screen

- [x] Add failing tests for email-only pending state and real resend requests.
- [x] Remove demo-code storage and preserve pending email on reload.
- [x] Implement resend, cooldown, delivery failure and returning-user entry.
- [x] Preserve stale session, verification and reset guards.
- [x] Run frontend tests, lint and production build.

Files: frontend auth context, signup/login/verification/reset screens, shared API
error handling and their tests. Keep the existing layout and styling.

## Atlas and browser verification

- [x] Test expiry and five wrong attempts before cleanup.
- [x] Verify successful consumption once across independent connections.
- [x] Check cooldown and limits across reconstruction.
- [x] Check failed delivery preserves the active code and wrong-attempt count.
- [x] Check late sends cannot replace a newer resend or restore verified state.
- [x] Verify signup, reload, resend, verification and sign-in in browser cases.
- [x] Run full regression checks after the combined changes.

New Atlas tests own random collections and drop only those collections. Browser
tests use a synthetic mail adapter. Private environment values never appear in
test logs or repository files.

## Review and publication

- [x] Obtain independent correctness and security reviews after tests pass.
- [x] Address concrete findings and rerun affected checks.
- [x] Update setup and API documentation and record validation evidence.
- [x] Publish a focused PR for #239 and request teammate review.
- [x] Leave the PR unmerged and #239 open until reviewed integration is complete.

Published as #240 with Omer and Sherry requested for review. Validation evidence
is recorded in `docs/testing/239-signup-email-verification.md`.
