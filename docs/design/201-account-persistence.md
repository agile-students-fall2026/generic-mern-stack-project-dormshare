# Account persistence

Current signup email behavior is specified in
[the #239 interface](239-signup-email-interface.md). It replaces the earlier
on-screen code response with Brevo delivery and real resend. Public verification
uses the new persistent service. The legacy repository `verify` helper remains
only for isolated historical fixture tests. JWT and recovery were completed in
#202 and #204 after this original persistence plan.

Implements #201 against the shared contract in `197-database-contract.md`.
The base is the reviewed validation branch at `5709c9f`. Connection and
validation code must reach master before this change merges.

## Existing code

`routes/accounts.js` implements signup, verification, login, profile updates
and local sample access. `app.js` creates credential and session maps.
`services/recovery.js` uses credential object identity and store lookups to
fence overlapping resets and delivery completions. Its current tests deliberately
pause those lookups. Feature routes still obtain public user names and IDs from
the shared mock store.

## Model and storage

Register one private User model on the shared connection. Keep public user IDs
as strings. Retain numeric feature IDs. User has an explicit `kind` of registered
or demo, names, campus area, verification state and nonnegative authVersion.
Registered accounts have a normalized NYU email, scrypt salt and binary hash,
and an optional private signup-code digest. Demo accounts omit these secrets.
Create unique indexes on public ID and on string-valued email only. No TTL index
may delete User records. Private fields are excluded by default and by explicit
response projections.

## Repository interface

`createAccounts({ User, store, auth })` returns these asynchronous operations:

- `findByEmail(email: string): Promise<AccountSnapshot | null>`
- `findById(id: string): Promise<AccountSnapshot | null>`
- `create(user: UserInput, credentials: CredentialInput): Promise<AccountSnapshot>`
- `verify(email: string, code: string): Promise<AccountSnapshot | null>`
- `updateProfile(id: string, fields: ProfileInput): Promise<AccountSnapshot | null>`
- `isCurrent(snapshot: AccountSnapshot): Promise<boolean>`
- `changePassword(snapshot: AccountSnapshot, credentials: PasswordInput): Promise<boolean>`
- `demoUsers(): Promise<PublicUser[]>`
- `directory(): Promise<PublicUser[]>`

AccountSnapshot contains the user and private credentials. Route serializers
always allowlist profile fields. The database implementation reads fresh records
and uses conditional writes. Password changes compare captured authVersion and
salt, then increment authVersion atomically. Verification consumes its digest
once and does not overwrite password or profile fields. Concurrent duplicate
registration returns the existing 409 response.
Snapshot checks and password CAS match stable user ID, registered kind,
normalized email, captured authVersion and salt. Never authorize a replacement
account using a previous account's snapshot.

Fixture-only calls to createApp without a database retain the existing store and
credential maps behind the same interface. Production startup supplies User and
never chooses the fixture adapter. Preserve original store-load checkpoints in
fixture tests so stale-response and recovery races remain covered.

## Integration

Keep all existing route paths, status codes and success shapes. Apply shared
request validation before database reads or writes. Keep opaque sessions in this
task; bind database sessions to the captured authVersion and compare the persisted
version on use so an overlapping reset cannot install a usable stale session.
JWT replacement and route guards remain #202. Sample login queries persisted
demo kind. It cannot authorize an identity solely because Mockaroo returned it.
Existing sample IDs work after explicit shared seeding. Startup never imports
samples or creates accounts automatically.

A temporary feature-directory wrapper merges only safe User projections into
the unmigrated feature store. Preserve references to all feature arrays so their
existing updates still work. The public directory exposes only `{ id, name }`,
using each student's chosen display name with a legacy-name fallback. Never merge
private User documents, email or credentials into it.
Remove the wrapper with the shared mock bootstrap in #219.

Recovery codes, proofs and attempt limits remain process-local until #204.
Account lookups and password changes use the repository now, so resets update
the persisted password. Replace credential-reference checks with repository
revision checks, recheck local recovery state after every awaited lookup and
claim the grant before the conditional password write. Preserve verification,
single-use proof, delivery ordering and session revocation. Synthetic adapters
remain mandatory in automated tests.

## Work and verification

1. Add failing model tests for registered/demo shape, private selection,
   normalization and partial unique email indexes. Implement User and register it.
2. Add failing repository tests for conditional verification/password writes,
   duplicate signup, public projections and fixture compatibility. Implement the
   account repository and the temporary public directory wrapper.
3. Wire routes and recovery to the repository. Retain and run existing account,
   demo, recovery and frontend integration suites. Add tests for persisted paths
   and for local recovery races introduced by asynchronous account writes.
4. Add isolated Atlas tests using random collections in a dedicated test database.
   Verify duplicate-email races, verification consumption, profile ownership,
   password changes and fresh-process persistence. Cleanup only owned collections.
5. Run full backend and frontend tests, shared Atlas checks when reachable, and
   whitespace checks. Review correctness and security independently. Publish a
   separate feature PR and request Sherry's review. Do not merge or close #201
   without the required live persistence evidence.

Contribute password-free demo User records through the existing shared seed
fixture shape. Registered and recovery fixtures remain synthetic test data.

## Verification on December 1, 2026

- 564 backend tests pass. Coverage includes the account store, directory bridge,
  recovery service and model: 98.92% statements and 96.29% branches overall.
- 215 frontend tests pass, including the real account/backend integration and
  stale session response cases.
- The two User fixtures from the shared seed branch validate against this User
  schema without database writes. No fixture changes or startup seed were needed.
- Correctness and security reviews have no outstanding findings. Real Mongoose
  query validation and Unicode password length have dedicated regression tests.
- All 14 Atlas checks pass, including the seven new account checks and their
  fresh-process persistence helper. Tests used and cleaned up random collections
  in the dedicated test database. Application records were not changed.
- The dependency code is still on the reviewed validation branch rather than
  master. Reconcile that integration before merging. This change does not close
  #201 until peer review and the required upstream integration are complete.

## Report regression from peer review

The directory overlay returned a new top-level object, so a report array first
created by the reporting route disappeared on the next load. Initialize that
optional array in the cached store before creating the user overlay. Existing
report arrays and cached users remain unchanged.

The new route regression first failed with a 404 after report creation. It now
checks retrieval, consecutive DS-101/DS-102 IDs and shared cached storage. A second
test preserves existing reports. Both pass with the full 564-test backend suite
and 215 frontend tests. The stacked JWT branch also retains its bootstrap privacy
checks. This fixes the temporary store behavior; MongoDB report persistence still
belongs to #218.
