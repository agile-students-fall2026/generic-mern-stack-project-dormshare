# Signup verification evidence (#239)

Verified on December 5, 2026, on a feature branch based on master `f21a930`.
The checks ran with Node 26.4.0. No project dependencies were added.

## Automated results

- Backend coverage run: 657 tests pass. Overall coverage is 97.05% statements
  and 93.55% branches. The verification service has 100% statement coverage;
  its repository has 94.52% statement coverage.
- Frontend: 253 tests pass. Lint and production build pass.
- Full explicit Atlas suite: 53 checks pass, including twelve signup verification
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

## Public admission review follow-up

Omer identified that only eligible accounts reserved private delivery jobs.
Using those jobs as public capacity made later resend availability depend on
account eligibility and provider completion.

The fix adds a separate private admissions array on the shared control record.
Each accepted eligible, unknown or verified address holds one reservation for
25 seconds. No-email requests and completed or failed deliveries keep that full
reservation. Private email leases retain their own twenty-job limit. When they
are full, resend still acknowledges admitted requests and preserves existing
verification state. Existing control records safely initialize admissions.

The new service regressions first failed against the previous head. They now
cover equal capacity for all account classes, successful, failed and held mail,
exact expiry boundaries and reconstruction. Held jobs remain capped as the
logical clock advances beyond 45 seconds. HTTP tests compare all three address
classes with public capacity full and private delivery leases full. Atlas tests
check all three classes across independent connections and an older control row.

Independent correctness and security reviews found no remaining issues in this
amendment. No frontend behavior or public response shape changes.

The review update passed all 657 backend tests with coverage, all 253 frontend
tests and the full 53-check Atlas suite. The unchanged frontend retains the
earlier lint, build and browser verification above.

## Boundaries

Atlas checks create random dedicated test collections and remove only collections
they own. No application data was seeded or reset. No live email was sent, and
no credentials were added to source or logs. Live inbox delivery remains an
explicitly authorized follow-up check.

Deploy the frontend and backend together. Previously unverified accounts must
request an emailed code through the new verification page. Existing verified
accounts and password recovery remain available with their current credentials.
