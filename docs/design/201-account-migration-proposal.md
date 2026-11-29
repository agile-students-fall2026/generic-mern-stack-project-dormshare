# Account migration proposal

Status: proposed for review. This document does not establish the shared schema.

Related work: #181, #197, #198, #199, #200, #201, #202, #203 and #204.

## Current state

Checked on November 28, 2026 against master at `7920905`.

- #201 through #204 are assigned to Hassan and have Todo status.
- #197 through #200 are assigned to Sherry and have Todo status.
- There are no open PRs or comments on those eight tasks.
- The Sprint 3 milestone has 41 open issues and no closed issues.
- Project board fields could not be checked because the current token lacks
  `read:project`. Issue statuses are available through the repository API.
- The repository has a database connection checker, but startup does not yet
  connect to Mongoose. There are no shared account models or seed commands.
- Baseline checks passed: 512 backend tests, 215 frontend tests, frontend lint
  and a production build. Tests used fixtures and synthetic email adapters.

Unpublished work may exist. Confirm the shared contracts with Sherry before
implementing the database migration.

## Existing behavior to preserve

`back-end/routes/accounts.js` validates NYU signup data, normalizes email,
hashes passwords with salted scrypt and creates `account-*` user IDs. User
profiles live in the mock store. Credentials and opaque bearer sessions live
in maps created by `back-end/app.js`.

The existing response contracts are:

| Endpoint | Success response |
| --- | --- |
| `POST /api/auth/signup` | 201, `{ user, demoCode }` |
| `POST /api/auth/verify` | 200, `{ user }` |
| `POST /api/auth/login` | 200, `{ user, token }` |
| `GET /api/users/me` | 200, `{ user }` |
| `PUT /api/users/me` | 200, `{ user }` |

Registered profiles expose only `id`, `email`, `displayName`, `campusArea` and
`emailVerified`. Public feature data must keep its existing privacy filter.
Passwords, hashes, salts and private verification data must stay out of those
responses. The returned six-digit `demoCode` is an existing demo exception.
Keep that behavior separate from the eight-digit emailed recovery code.

`back-end/middleware/currentUser.js` currently assigns both
`authenticatedUserId` and `currentUserId`. Without a bearer, `currentUserId`
falls back to `owner-1`. Remove that fallback from protected actions in #202.
Public browse and other public reads still need to work without a token.

`front-end/src/services/api.js` already sends bearer tokens and rejects stale
responses after an identity change. `front-end/src/context/authSession.js`
guards overlapping signup, login, profile and reset requests. Signed-in
sessions currently disappear on refresh. Only pending verification is stored.

## Proposed choices for Sherry's schema review

### IDs

Prefer stable public string IDs in API responses and relationship fields.
Keep existing sample IDs and the `account-*` namespace for registered users.
MongoDB may use an internal `_id`, which should not leak into API responses.
This limits changes to listings, bookings, conversations and browser caches.

The alternative is to expose ObjectId strings and migrate all sample IDs and
references together. That requires agreement from every feature owner. A mix
of old public IDs and new ObjectId references needs explicit mapping and adds
another source of mismatches.

Sherry should confirm one reference convention in #197 before models land.
Existing code infers sample accounts from the ID prefix. If IDs change, replace
that inference with an explicit sample marker before allowing demo sign-in.

### Account storage

Prefer one private account document for each registered user. It should hold
the stable public ID, normalized email, profile fields, verification state,
salt, password hash, pending verification digest and a numeric auth version.
Use a unique index on normalized email and a unique index on the public ID.
Keep hashing parameters compatible with existing scrypt credentials.

A separate credentials collection is possible, but creates coordinated writes
for registration and password changes. Use it only if the shared schema needs
that split. Feature owners should consume public user projections rather than
loading private account documents into general feature responses.

Keep the verification code digest private. Consume it only once. The existing
signup demo may return the initial plaintext code, but must not store it as a
public user field. Preserve verification status when changing a password.

Reserve the auth version in the schema for #202 and #204. Do not implement JWT
or recovery persistence inside the #201 PR.

### Shared authentication middleware

Prefer these contracts for #202 so existing feature routers need few changes:

- `currentUser(request, response, next)` verifies a supplied bearer and loads
  its account. On success it sets `authenticatedUserId` and `currentUserId`
  to the same public string ID. Without a bearer it leaves both unset.
- Add `requireUser(request, response, next)` as the shared protected-route
  guard. It returns 401 when no verified identity is available.
- A malformed, expired or invalid bearer returns 401. So does a token for a
  missing account or an earlier auth version. Database outages return a safe
  service error through the shared error handler.
- Use signed, expiring JWTs. The proposed claims are `sub` for the public user
  ID and `authVersion` for revocation, plus standard issue and expiry times.
  Pin the verification algorithm. Read signing secrets from ignored settings.
- Every protected request compares the token version with the stored account
  version. A reset increments that version with the password update.
- Routers derive ownership from the verified ID. Body and query IDs cannot
  select the acting user. Public routes use an explicit public projection.

An alternative is to guard every feature router globally. Mixed public and
private listing routes make per-route guards clearer. Audit every route before
removing the fallback, including dashboards, chat, reports and handoff actions.

JWT expiry policy and the exact guard export need agreement before #202 starts.
Session restoration and browser storage policy belong to #203. Preserve the
existing `{ user, token }` response and bearer header while agreeing that policy.

### Validation and database connection

Use the connection and startup lifecycle supplied by #198. Do not introduce a
second connection helper. Startup must never seed or clear collections.

Use #200's validation and safe error format. Preserve `{ error }` and optional
`errors` for the frontend helper. Validate request types and allowed fields
before writes. Enforce email uniqueness in the database as well as validation.
Concurrent signup conflicts should return 409 without database diagnostics.

## Work split and completion checks

| Task | Scope | Additional checks |
| --- | --- | --- |
| #201 | Persist signup, verification and profiles | Concurrent normalized-email duplicates; single-use verification; private-field filtering; restart persistence |
| #202 | Issue and verify JWTs; shared guard; ownership | Bad signatures; expiry boundaries; absent and malformed bearer; missing account; stale auth version; cross-user writes; public reads |
| #203 | Restore and validate frontend sessions | Refresh; rejected or expired token; logout during restoration; account switch during a pending response; user-cache clearing |
| #204 | Persist recovery state and password changes | Code and proof expiry after restart; five wrong attempts across restarts; concurrent proof/reset; pending delivery ordering; revocation after restart |

Keep one reviewed feature PR per implementation task. The proposal is preparatory
work and does not complete #201. Its dependencies remain #197, #198 and #200.

Keep these existing regression suites during migration:

- `back-end/test/accounts.test.js` and `back-end/test/demoLogin.test.js`.
- `back-end/test/recovery.test.js`, `recoveryDelivery.test.js` and `config.test.js`.
- `front-end/test/authSession.test.js`, `api.test.js`, `accountRecovery.test.js`
  and `accountBackendIntegration.test.js`.

Use synthetic email delivery in automated checks. Add Atlas integration tests
against a dedicated test database with explicit cleanup boundaries. Prove that
an account, its verification state and an updated profile survive closing the
connection and starting a fresh backend process. Never clear a shared database.

## Recovery and seed integration

The current recovery service uses an in-process HMAC key, object identity and
Symbols to reject stale work. Persisting its maps alone cannot preserve those
checks after restart. #204 needs a stable private digest key and stored request
and password revisions. Expiry must be checked when a code or proof is used.
Consume proofs and update passwords atomically under the agreed database model.

Retain the 15-minute code lifetime, five wrong attempts, five-minute proof,
generic confirmations and account-specific session revocation. Keep existing
delivery ordering and admission-limit protections. Agree persisted limiter
records and indexes with Sherry before #204. Never send live email in tests.

Supply synthetic registered-user fixtures through #199's shared seed entry point.
Include an unverified account and a verified account with sample profile fields.
Generate password hashes through the account implementation. Do not commit a
reusable password, password hash, recovery code, proof or signing secret.
Recovery test records should cover expired and exhausted state without creating
a usable reset permission. Keep them separate from normal demo seeds.

Use insert-only seed behavior so reruns preserve changed profiles, passwords,
verification and auth versions. Coordinate any public sample-user records with
the shared seed owner. Password-free sample identities must never gain recovery
access through an accidental credential seed.

The unfinished local recovery-demo feature stays separate. Check its eventual
merge status before touching the same recovery or configuration files.

## Decisions needed before implementation

Sherry's review should confirm the public ID and relationship format, private
account model ownership, connection injection, validation format and seed API.
Then agree the middleware export and token policy with the protected-route owners.

Atlas persistence is not verified by the existing fixture-based tests. The local
backend has no Atlas URI configured at the time of this inspection. Obtain the
URI privately and use the agreed isolated test database before closing #201.
