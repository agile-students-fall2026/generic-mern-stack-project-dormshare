# Repeatable demo seed framework (#199)

This provides the explicit command and shared orchestration described in
[#197](197-database-contract.md). It uses #198's shared connection/counters and
#200's strict ID/date helpers. It does not change normal startup or feature routes.

## Commands and current status

From the repository root:

```sh
npm --prefix back-end run db:seed -- --dry-run
```

This works offline, validates the committed fixture graph and prints counts plus
required model names. It never connects to Atlas, opens HTTP or sends email.
It does not check the real model schemas or claim to have inserted records.

Once all required feature models are registered in `models/index.js`, stop
backend traffic on the shared development database, verify the private
`MONGODB_URI` target, then explicitly apply:

```sh
npm --prefix back-end run db:seed -- --apply --backend-stopped
```

Only those exact flag combinations are supported. The acknowledgement does not
stop running servers or detect other teammates' processes. Coordinate the run;
do not leave app traffic running while reserving incoming seed ID ranges.

Current master registers Counter, User, Listing and the private recovery models.
The apply command still requires the real Booking, Conversation, Message,
ItemRequest, QuickBorrowRequest and Review models. It reports missing models
before seed counters/records are written. It neither substitutes placeholder
production models nor omits related records. Applying the normal fixture pack
against all real feature schemas remains a team integration step before #199
is fully complete.

## Fixture ownership

`back-end/seed/fixtures.js` exports fresh synthetic data on each call. Team members
update their own records in that module in the same PR as their real model, with
cross-feature links coordinated during review:

| Owner | Fixture/model contribution |
| --- | --- |
| Hassan | Password-free demo User documents and account projections |
| Omer | Listings and reports |
| Aayan | Bookings, handoff/extension state and reviews |
| Yutong | Conversations, nested messages/offers and item-request responses |
| Samuel | Quick Borrow requests; isolated saved/read-state test fixtures |
| Sheharyar | Seed framework, validation, ID reservations and shared fixture coordination |

Users preserve String public IDs. Other record IDs follow #197. `rentals` is the
input name retained from the existing shared data; it writes to Booking's
`bookings` collection. Conversation messages are nested in the input, then split
into Message records with `conversationId`. A canonical sorted participant key
is generated for Conversation. Message IDs must be globally unique.

The default pack includes two demo users and related listing, completed booking,
conversation/text message, review, item-request response and Quick Borrow records.
Historical dates are deliberate sample data, not a promise of current availability.
Normal personal saves/read markers and reports start empty. The framework supports
their compound/public identities for future coordinated fixtures and isolated tests.
Keep personal marker arrays empty in normal demo data so reseeding cannot restore
a removed save or unread marker. Do not seed private recovery metadata.

Default users have `kind: demo`, `authVersion: 0` and no email, passwords, hashes,
verification digests, reset grants or JWTs. Unknown fields and registered-user
fixtures are rejected. Registered-account seeding is not implemented here: it
requires Hassan's account helper, explicit private runtime credentials and a
separately reviewed opt-in. Never add reusable credentials to the fixture module.

## Validation and write behavior

`seedDatabase({ database, fixtures })` performs these stages:

1. Validate the entire source pack and cross-record links. Reject wrong public ID
   types, duplicate IDs/compound keys, impossible dates/timestamps, self-rentals,
   invalid review participants, invalid chat responses and inconsistent accepted
   offer/booking pairs. Validate report ownership/listing links and marker targets.
2. Require every nonempty collection's real model on the supplied shared
   connection and an unconditional unique index on its public/compound identity.
   Strictly construct and validate every record through that feature's Mongoose
   schema before seed counter reservations or record writes. Schema drift is a public
   model-specific error; raw validator text/values are not printed.
3. Await index initialization. Initialize counters above stored IDs using actual
   model collection bindings; reserve every incoming numeric ID range with atomic
   `$max`. Reports reserve their numeric `DS-` suffix and keep the minimum 100.
4. In one Atlas transaction, read minimal identity/relationship fields for
   existing records. Refuse registered-user collisions or changed ownership and
   foreign-key bindings. Before inserting either missing side of an accepted
   offer/booking pair, validate the effective stored/new records: accepted state,
   reciprocal IDs and agreed dates/price must match. Existing complete pairs are
   preserved after later extensions/cancellation. Do not insert a new review
   against a stored booking that is no longer completed.
5. Apply only `$setOnInsert`, keyed by public ID or the exact compound identity.
   Return inserted/existing counts. No replacement, deletion, `$set` or `$inc` is
   applied to existing feature records. Existing user auth versions, changed
   fields, read markers and timestamps stay intact.

Records are explicitly validated through Mongoose first. The actual insert-only
operations use each model's native collection wrapper with the shared transaction
session. This is intentional: Mongoose query/timestamp hooks can otherwise add
updates to an upsert and change existing activity on a rerun. Feature owners must
put required seed invariants/defaults in schema validation/defaults or the fixture
preparation stage, not rely on `save`/query hooks that these writes do not run.
MongoDB unique indexes and any collection validators still apply.

A first-writer duplicate race retries the entire aborted transaction once. A
different-identity business-key conflict or other write failure aborts all feature
inserts and returns a safe error. Counters remain advanced, which intentionally
leaves gaps rather than reusing IDs. Do not manually lower them. There is no
reset/force mode. Normal `server.js`/`startServer.js` never imports seed code.

## Verification and remaining integration

`npm --prefix back-end test` covers offline preview, all-before-write validation,
real Mongoose schema checks with test schemas, missing-model/index/connection
refusal, insert-only updates, identity protection, counter ordering, transaction
session propagation, bounded retries and cleanup. Test schemas live only under
`test/helpers`; they are never registered by the app or seed command.

`npm --prefix back-end run test:atlas` adds six explicit #199 checks. They require
`TEST_MONGODB_URI` with database name `dormshare_test` or `dormshare_test_<suffix>`.
Every model, including Counter, binds to this run's random `test199_` collections.
Cleanup removes only collections created by that run and never drops a database.
The tests verify actual reruns after edits, reconnect/counter persistence,
registered-user identity refusal, rollback on a real different-identity unique
index conflict, and refusal to create a booking against a stored declined or
differently linked offer. They use test-only schemas so the framework can be checked before
the other feature models land. They do not prove feature/JWT migration completion.

Two additional account checks use the production User, Listing, RecoveryState and
RecoveryLimit schemas in random `test199_accounts_` collections. They verify that
demo users meet the account contract, that reruns preserve account versions and
listing edits, and that registered accounts and private recovery activity remain
unchanged. A registered/demo ID collision refuses feature inserts. Other feature
models in these checks remain test adapters. Offline account checks also reject
credentials, recovery fields and private recovery collections in normal fixtures.

Before closing #199, feature owners must register their actual schemas and verify
their fixture rows, run the normal seed command twice on the intended Atlas dev
database with the backend stopped, and demonstrate that existing activity survives.
Peer review/merge and the final #220 end-to-end checks are still required.
