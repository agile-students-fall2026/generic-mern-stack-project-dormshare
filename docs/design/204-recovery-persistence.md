# Persisted password recovery

Issue #204 starts from master `81b53a1`. The public recovery routes and the
contract in `197-database-contract.md` remain unchanged.

## Existing implementation

`services/recovery.js:createRecovery` owns request ordering, code issuance,
verification, proof consumption, limits and delivery scheduling. Its state is
currently held in Maps, Symbols and a process-local HMAC key. Its public methods
are `requestReset`, `verifyCode`, `resetPassword` and `idle`.

`services/accounts.js:createAccounts` supplies persistent and fixture adapters.
Persistent password changes already condition on public ID, registered kind,
normalized email, authVersion and salt. A successful change increments
authVersion. Caller transaction support is needed to consume a proof and update
credentials in the same transaction.

`routes/passwordRecovery.js` requires JSON before charging limits, uses the
direct socket IP, sets no-store headers and preserves existing response shapes.
Recovery mounts before bearer authentication. `services/recoveryDelivery.js`
already bounds delivery time and suppresses provider diagnostics. Keep these
contracts and use synthetic delivery in every automated test.

## Required behavior

- Codes contain eight digits, including leading zeroes, and expire exactly
  fifteen minutes after request admission. Five wrong attempts invalidate a
  code across all IPs and backend instances.
- Correct verification atomically replaces the code with one five-minute,
  single-use proof and fences deliveries pending at proof time.
- A reset transaction consumes proof, changes credentials and increments
  authVersion together. A failed transaction leaves the proof usable.
- Preserve email verification state, unused signup verification and the login
  check that rejects an old-password login paused across a reset.
- Reserve delivery ordering before account lookup. Superseded lookup must not
  send. Activate only after successful delivery, fresh credential checks and
  deadline checks. A failed latest delivery leaves the last active code usable.
- A newer active code can invalidate a reset paused before its claim. Once reset
  commits, stale deliveries cannot activate. Send the notice after commit.
- Avoid reissuing a code generated for an address within the previous hour.
  Keep this history even if active state expires and TTL deletion runs.

## Limits that must survive restart

- Request IP: twenty accepted attempts per rolling hour.
- Address: five per rolling hour and at least one minute apart. Unknown and
  suppressed addresses receive the same generic confirmation.
- Verification and reset share ten attempts per IP per fifteen minutes,
  including malformed inputs.
- Each limiter scope bounds metadata at 10,000 keys by default. Capacity fails
  closed with 503 and expired entries release capacity.
- Public admission defaults to twenty reservations lasting twenty-five seconds.
  Known, unknown, finished and pending jobs share the same boundary. Completion
  does not release reservations early. Private jobs are separately bounded.
- Existing verification and reset remain usable when public admissions are full.
  Failure to admit a password-change notice must not undo a successful reset.

## Storage requirements

Use the shared connection. Register private RecoveryState and RecoveryLimit
models, unique user and limiter keys, and independent expiry indexes. Store
only code/proof digests with stable private digest configuration and persisted
revisions. Never put recovery TTL indexes on User. Always check expiry during
use because TTL deletion is asynchronous. Keep mail and other external effects
outside retrying database transactions.

## Verification requirements

Retain the regressions in `test/recovery.test.js`: synthetic delivery, fixed
time, repeated code generation, paused lookup and delivery, failed conditional
writes, capacity boundaries and overlapping requests. Add schema and repository
checks for the private persisted state.

Follow existing isolated Atlas suites: require the dedicated test database,
create random owned collections and remove only those collections. Prove state,
limits and attempts survive reconnect and a fresh process. Cover concurrent
verification/reset, rollback, stale delivery, explicit expiry before TTL cleanup,
retained code history, secret-free projections and JWT revocation.

The separate recovery demo worktree and main checkout remain untouched. No live
mail or application seeding is authorized by this task.

## Interface and implementation plan

Keep the existing fixture recovery implementation. Production selects
`createPersistedRecovery({ database, accounts, deliver, secret, now, policy,
repository? })`, with the same four public methods. No database-backed caller
falls back to the fixture Maps. Missing models, delivery or a valid secret
disable recovery with the existing safe 503 and leave accounts available.
Require RECOVERY_SECRET with at least 32 UTF-8 bytes and use distinct HMAC
domains for address, IP, code and proof digests. Rotation invalidates old grants.

`createRecoveryRepository({ connection, RecoveryState, RecoveryLimit, accounts })`
exposes `transact(work)`. Its private transaction context has `control`,
`getLimit(scope, keyDigest)`, `putLimit(record)`, `countLimits(scope, time)`,
`getState(userId)`, `getGrant(digest)`, `putState(record)`, `deleteState(userId)`,
`guardCredentials(snapshot)` and `changePassword(snapshot, credentials)`.
Callbacks return outcomes; public errors are raised only after commit so failed
guesses and charged limits remain recorded. Unexpected failures abort.

Every short transaction first updates one permanent control record. This
serializes exact capacity checks and state transitions across backend instances.
Its bounded admission expirations and private job leases persist across restart.
Mail, normal account lookup and password hashing stay outside transactions.
Database operations inside one transaction remain sequential. Initialize the
control record with duplicate-key race handling and no seed side effects.

RecoveryState has unique userId, private addressDigest, requestRevision, optional
active `{ kind, digest, expiresAt, attempts, authVersion, salt }`, recent code
digests with admission timestamps, and cleanup expiresAt. Its cleanup horizon
retains one-hour history; active.expiresAt independently enforces permission
expiry. RecoveryLimit has scope, keyDigest, bounded times, address requestRevision
and recentCodes, and expiresAt. Scopes are request-ip, request-address, verify-ip
and control. Control alone has no cleanup deadline and carries revision,
admissions and bounded jobs. Both schemas serialize to an empty public object.

Recent-code history also belongs to the address limit, so replacement account
IDs cannot bypass it. History uses original admission timestamps, matching
`issueCode` in the existing implementation. Limit TTL is independent of active
code and proof lifetime. Bounded histories contain at most ten digests.

Add optional caller session support to persistent account reads and password
writes. `guardCredentials(snapshot, { session })` conditionally changes a private
User recoveryFence nonce. Activation and correct verification use that write to
conflict with concurrent credential changes. Reset uses the existing conditional
password write in the proof-consumption transaction. Signup verification fields
are never modified by these guards.

1. Add failing private schema tests, implement model registration and the private
   User fence, and verify normalization, bounds, indexes and serialization.
2. Add failing repository and persistent-service tests with synthetic adapters.
   Implement committed limiter outcomes, delivery fencing, proof replacement,
   transactional reset, notice admission and stable digest configuration.
3. Wire the persistent factory and optional account sessions. Update isolated
   Atlas model fixtures without touching application collections. Retain legacy
   fixture and frontend recovery regressions.
4. Add Atlas restart/process, concurrent proof/reset, rollback, attempt/limit,
   delivery ordering, explicit expiry, history and private-storage checks.
5. Run backend, frontend, coverage and browser checks. Obtain independent
   correctness and security review. Publish a separate PR to master and request
   review. Keep #204 and story #181 open until review and merge.

References: [Mongoose transactions](https://mongoosejs.com/docs/transactions.html)
and [MongoDB TTL behavior](https://www.mongodb.com/docs/manual/core/index-ttl/).

## Private work cancellation

A private job has a fifteen-second cancellation deadline inside its
forty-five-second wall-clock lease. Resource leases use wall time independently
of the injected permission clock. A delayed lease claim leaves a further
ten-second margin before expiry. Native account reads receive the abort signal
and a ten-second server execution bound. Provider requests combine that signal
with their existing ten-second delivery timeout. Cancellation is checked again
before delivery and activation. Custom delivery adapters must honor the optional
second argument `{ signal }`.

Review reproduced a lookup exceeding shared private capacity when its old lease
expired. Regressions now cover a paused lookup with the permission clock advanced
past forty-five seconds, cancellation before lease expiry, native MongoDB abort
handling and propagation to the provider request.

Native cancellation follows the [MongoDB driver abort contract](https://www.mongodb.com/docs/drivers/node/current/crud/query/cursor/).

## Verification on December 2, 2026

- All 623 backend tests pass. Overall measured coverage is 98.13% statements
  and 94.50% branches. The repository has full measured statement coverage;
  persisted recovery has 98.36% statements and 88.20% branches.
- All 36 Atlas checks pass, including seventeen recovery cases for reconnect,
  independent apps, fresh processes, shared limits, expiry, concurrent proof
  and reset consumption, actual password-write rollback, stale delivery,
  retained history, native cancellation and private projections.
- All 245 frontend tests pass. Frontend lint, production build and whitespace
  checks pass.
- All eight existing recovery browser scenarios pass in Chromium and WebKit.
  Their fixture setup now uses the shared signed-token helper. These browser
  cases use the database-free adapter; Atlas cases verify the persisted path.
- Independent correctness review reproduced a private work lease capacity gap.
  Cancellation and wall-clock lease regressions failed before correction and
  now pass. Follow-up correctness and security review have no open findings.
- Test email used synthetic capture adapters only. Atlas suites created and
  removed only their owned random collections. Application records and live
  inboxes were not touched.
- Added only the missing RECOVERY_SECRET to ignored local backend settings.
  No credential values were displayed or committed. Every deployed backend
  must use the same stable private value. Newly deployed recovery requires a
  fresh request for any code issued by the previous in-memory implementation.
- Peer review and merge remain required for #204 and story #181.
