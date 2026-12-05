# Signup email verification implementation plan (#239)

Goal: send signup codes and real resends through Brevo while preserving account
privacy, persisted recovery and session behavior.

Use the contracts in `docs/design/239-signup-email-interface.md` and the matching
design spec. Keep Node 20.19 compatibility and existing dependencies. All email
checks use synthetic delivery. Do not merge or send live email.

## Backend delivery and state

- [ ] Add failing tests for the new Brevo message and private verification rules.
- [ ] Add private nested User verification state and VerificationLimit indexes.
- [ ] Implement the transactional repository and persistent verification service.
- [ ] Connect signup, verification and real resend through the service.
- [ ] Replace test response-code access with explicit synthetic captured messages.
- [ ] Run the backend suite and confirm all tests pass.

Files: `back-end/models/user.js`, `back-end/models/verificationLimit.js`,
`back-end/models/index.js`, `back-end/services/verificationRepository.js`,
`back-end/services/verification.js`, `back-end/services/recoveryDelivery.js`,
`back-end/services/accounts.js`, `back-end/routes/accounts.js`, `back-end/app.js`
and backend tests. Public methods and outcomes are specified in the interface.

## Browser session and verification screen

- [ ] Add failing tests for email-only pending state and real resend requests.
- [ ] Remove demo-code storage and preserve pending email on reload.
- [ ] Implement resend, cooldown, delivery failure and returning-user entry.
- [ ] Preserve stale session, verification and reset guards.
- [ ] Run frontend tests, lint and production build.

Files: frontend auth context, signup/login/verification/reset screens, shared API
error handling and their tests. Keep the existing layout and styling.

## Atlas and browser verification

- [ ] Test expiry and five wrong attempts before cleanup.
- [ ] Verify successful consumption once across independent connections.
- [ ] Check cooldown and limits across reconstruction.
- [ ] Check failed delivery preserves the active code and wrong-attempt count.
- [ ] Check late sends cannot replace a newer resend or restore verified state.
- [ ] Verify signup, reload, resend, verification and sign-in in browser cases.
- [ ] Run full regression checks after the combined changes.

New Atlas tests own random collections and drop only those collections. Browser
tests use a synthetic mail adapter. Private environment values never appear in
test logs or repository files.

## Review and publication

- [ ] Obtain independent correctness and security reviews after tests pass.
- [ ] Address concrete findings and rerun affected checks.
- [ ] Update setup and API documentation and record validation evidence.
- [ ] Publish a focused PR for #239 and request teammate review.
- [ ] Leave the PR unmerged and #239 open until reviewed integration is complete.
