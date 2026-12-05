# Signup verification evidence (#239)

Verified on December 5, 2026, on a feature branch based on master `f21a930`.
The checks ran with Node 26.4.0. No project dependencies were added.

## Automated results

- Backend coverage run: 649 tests pass. Overall coverage is 97.04% statements
  and 93.60% branches. The verification service has 100% statement coverage;
  its repository has 94.44% statement coverage.
- Frontend: 253 tests pass. Lint and production build pass.
- Full explicit Atlas suite: 49 checks pass, including eight signup verification
  checks and the existing account, JWT and recovery checks.
- Chromium and WebKit each pass four signup browser cases and all 14 existing
  session restoration cases.
- Git whitespace checks pass.

## Covered behavior

Signup sends a six-digit plain-text email through the Brevo adapter. The adapter
is replaced by a synthetic provider during tests. Responses contain a profile
and delivery status, with no code or session token. A delivery failure preserves
the newly created account and permits resend.

Tests cover expiry before cleanup, five incorrect attempts, single use across
independent connections, verification in a fresh backend process, persistent
cooldown, bounded send and verification limits, shared mail capacity, timeout,
repeat-code prevention and code secrecy. Failed resend preserves the active code
and its wrong-attempt count. Late delivery cannot replace a newer request or
restore verification state after success. Password changes preserve valid signup
verification and do not verify an account.

Browser checks cover signup, reload, countdown, resend, rejection of an old code,
verification, sign-in, returning students, delivery-failure retry and changing
email during cooldown. Existing session cases cover refresh, expired and revoked
sessions, recovery navigation and delayed activity from a prior account.

## Test-first and review fixes

Initial model and delivery tests failed because the schema and signup email kind
did not exist. Service tests failed before the new factory was implemented.
Frontend tests failed before email-only storage and real resend existed.

Independent review found an email-entry navigation issue during cooldown. A
browser regression failed before adding a return to code entry and applying the
cooldown to the selected address. It now passes in both browsers.

Security review found that resend waited for provider delivery only for eligible
accounts. Held-provider service and HTTP tests failed before changing resend to
acknowledge bounded work before delivery. They now pass. The separate signup call
still returns delivery status for the account it just created. Final correctness
and security rechecks found no remaining findings.

## Boundaries

Atlas checks create random dedicated test collections and remove only collections
they own. No application data was seeded or reset. No live email was sent, and
no credentials were added to source or logs. Live inbox delivery remains an
explicitly authorized follow-up check.

Deploy the frontend and backend together. Previously unverified accounts must
request an emailed code through the new verification page. Existing verified
accounts and password recovery remain available with their current credentials.
