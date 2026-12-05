# Signup email verification and resend (#239)

Account creation must send a six-digit code through the existing Brevo adapter.
The user enters it on the verification screen before signing in. Resend sends a
fresh code. API responses and browser storage contain no verification codes.

## Scope and approach

Keep the current code-entry flow. Email links would change navigation and need a
new callback contract. Brevo templates would add dashboard setup without changing
the required behavior. Extend the existing plain-text delivery adapter instead.
Use the existing private sender settings and stable secret with separate signup
HMAC domains. Password recovery keeps its current API and behavior.

## Verification rules

- Codes expire after 15 minutes. Five incorrect attempts exhaust the active code.
- Successful verification is atomic and single-use across backend instances.
- Resend has a 60-second address cooldown, at most five sends per hour per
  address, and bounded IP send and verification limits.
- Code digests, deadlines, attempts and send limits persist in Atlas. Only
  private fields or collections hold verification metadata. No plaintext code is
  stored, logged, returned or seeded.
- Expiry is checked during verification. Background cleanup never deletes users.
- A resend activates its code only after successful delivery. A failed delivery
  preserves the previous active code. A delayed delivery cannot replace a newer
  request or restore state after verification.
- Password reset does not verify an account or erase its valid signup code.
- Unknown and verified addresses get the same resend confirmation. Sample users
  remain password-free and cannot enter this workflow.
- Mail work has a timeout and bounded shared capacity. Provider errors never
  expose private details. Missing configuration fails safely.

## User flow

Signup creates one unverified account. The response contains its public profile
and delivery status, but no code or session token. A delivery failure keeps the
user on the verification flow with a retry message and working resend control.
Duplicate signup does not replace an existing password. A returning unverified
student can reopen verification using their email and request another code.

The verification screen names the destination address, explains expiry and offers
real resend with pending, success, failure and cooldown states. Confirm and resend
cannot race in the UI. Reload preserves only pending email and public status.
Success returns to sign-in. Existing session and password-reset race protections
remain in place.

## API contract

`POST /api/auth/signup` keeps its current input and returns HTTP 201 with
`{ user, verification: { delivery: "sent" | "failed", retryAfterSeconds } }`.
Delivery failure leaves the created account unverified and permits resend.

`POST /api/auth/resend-verification` accepts `{ email }`. It returns HTTP 202
with `{ message: "If this email needs verification, a code will be sent.",
retryAfterSeconds: 60 }` for eligible, unknown and verified addresses. A bounded
cooldown response uses HTTP 429 and `Retry-After`. Provider outcomes are private.

`POST /api/auth/verify` keeps `{ email, code }` and returns HTTP 200 with the
public `{ user }`. Invalid, expired, exhausted and reused codes share a safe
HTTP 400 error. Sign-in remains a separate step.

Private nested User verification state makes code consumption and verification
one atomic account update. A separate private VerificationLimit collection holds
shared throttles and delivery capacity. Its transient rows may expire; User
documents never have a TTL index.

## Verification

Use failing tests before each implementation slice. Cover delivery payloads,
signup secrecy, real resend, cooldown, attempt exhaustion, expiry, single use,
delivery failure, stale completion, signup after reload, and recovery interaction.
Use isolated Atlas collections for restart and competing backend checks. Run the
backend and frontend suites, lint, build and relevant browser cases. Automated
email delivery uses synthetic adapters. No live email is authorized by this task.

Keep the work on a separate feature branch, link its reviewed PR to #239, and do
not merge it without an explicit request. Preserve other owners' feature work and
the stable main checkout.
