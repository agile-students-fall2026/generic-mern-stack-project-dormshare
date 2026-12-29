# DormShare backend

The current portfolio API uses MongoDB persistence, accepts valid email addresses from any domain, and keeps email verification. Public marketplace reads are anonymous. Private reads and user interactions require server-side authentication and participant or ownership checks. Historical issue references below document the implementation history. For current setup and product context, start with the [root README](../README.md).

## Run locally

From `back-end/`:

```sh
npm install
```

If you already have `.env`, keep your existing values, including `MONGODB_URI`.
`MOCKAROO_API_KEY` is no longer used and can be removed (#219).

For first-time setup, copy the template without overwriting an existing file:

```sh
cp -n .env.example .env
```

Set `MONGODB_URI` to the team's private Atlas SRV connection URI, including an
application database name (for example, the `/dormshare` path). Use the free Atlas
cluster, create a database user with application read/write access, and allow
your development machine through Atlas network access. Do not install MongoDB
locally. Passwords with URI special characters must be percent-encoded.

Keep the real URI and credentials out of Git, screenshots and issue comments.
Submit required `.env` files privately to course staff through the team channel.
No frontend environment variable should contain a database URI.

Check the connection using the same configuration loader as the server:

```sh
npm run db:check
```

Every feature reads and writes MongoDB; nothing is fetched from Mockaroo at
runtime (#219). For sample records, use the explicit seed script below. Then run:

```sh
npm run dev
```

The server uses `http://127.0.0.1:3001`. Restart it after changing environment files.
Exported environment values take priority, followed by `back-end/.env.local`,
then `back-end/.env`. These files are resolved relative to the backend server.
Normal server startup now requires Atlas. It waits for the connection and shared
counter initialization before opening HTTP, and exits with a safe error on
failure. It never seeds or clears feature records. SIGINT/SIGTERM stop HTTP,
drain requests (bounded to ten seconds), and close the connection. Database
disconnects return safe 503 API responses until the connection recovers.

- `GET /api/health` returns `{ "status": "ok" }` without loading feature data;
  it returns 503 while the injected Atlas connection is disconnected.
- `GET /api/mock-data` returns a privacy-scoped bootstrap. Anonymous visitors get
  public users and published listings. Private arrays are empty. Signed-in users
  get their rentals and chats plus permitted references and request responses.
  The frontend reloads this bootstrap when the active identity changes.
- Failed data loads return safe JSON errors. A missing key returns 503. An
  upstream failure or invalid response returns 502. A later request can retry.

### Production configuration preflight (#265)

Use [the blank production example](.env.production.example) to prepare the
server's private `back-end/.env` or equivalent container runtime variables.
Preserve any existing private file. Restrict its filesystem permissions to the
account running deployment and the backend. Keep real values out of the example,
Git, screenshots, issue comments and Docker images/build arguments.

The backend and preflight both read exported environment variables first, then
`back-end/.env.local`, then `back-end/.env`. Exported blank values also take
precedence. Neither command automatically reads `.env.production` or the example.
Check for an old `.env.local` before using the server's `.env`. When using Docker,
run the preflight with the same runtime environment used to start the app.

After installing backend dependencies, run:

```sh
npm --prefix back-end run config:check:production
```

The command prints only fixed check names and `OK`/`INVALID`, and exits 0 only
when all checks pass. It reads settings without starting HTTP, connecting to
Atlas, issuing tokens, sending mail or changing files. It checks:

- `NODE_ENV=production` and an explicit `DEMO_LOGIN_ENABLED=false`.
- An Atlas SRV URI with an explicit application database, using the existing URI
  validator. Production preflight rejects `dormshare_test` and every
  `dormshare_test_` prefixed name, including case variants and URL-encoded names.
  It reports only `MONGODB_URI: INVALID`, without printing the name or URI.
  This guard applies only to the production preflight; ordinary development and
  dedicated Atlas tests keep their existing behavior. The operator must still
  confirm that any accepted database is the intended production target.
- A nonblank JWT signing secret of at least 32 UTF-8 bytes.
- `RECOVERY_CONFIGURATION`: the recovery secret, Brevo API key, sender address
  and sender display name must pass the existing configuration validators.
- Separate JWT and recovery secrets. Generate them independently with a secure
  random source, keep them stable across restarts, and use the same deployment
  values on every backend connected to that environment. Do not commit them.
- A port from 1 through 65535. If absent, the existing default is 3001. Ephemeral
  port 0 remains available to ordinary test startup, but fails this preflight.

A successful preflight confirms configuration format only. It does not prove
Atlas connectivity/permissions, Brevo key authorization, sender verification,
email delivery, Docker secret exclusion or that the deployed process uses these
settings. Follow it with `npm --prefix back-end run db:check` and the deployment
owners' live HTTPS and registered-account checks. Do not seed during preflight,
startup or deployment. Submit any required private settings to course staff only
through the team's private channel.

Production already rejects demo sign-in and demo JWTs even if somebody sets the
demo flag to true. The preflight additionally requires the explicit false flag.
Reuse `test/demoLogin.test.js` and `test/jwtAuthorization.test.js` for that runtime
behavior. On the deployed site, confirm both demo endpoints return 404, and
confirm normal registered-account sign-in still works. Keep #265 open until the
real server's settings and these live checks are verified.

Connecting Atlas alone does not migrate the features: current feature data still
stays in memory and resets on restart until each feature owner's migration lands.
Only shared counters are persisted by #198. Do not present the existing mock
flows as proof of database persistence.

## Shared database integration (#198)

See the [schema/API contract](../docs/design/197-database-contract.md), currently
under peer review in #223. #198 is built on that branch and must follow any
agreed changes before merge.

The server creates one connection and injects the following into
`createApp({ database })` and `app.locals.database`:

```js
const { connection, models, allocateId, reserveIds } = request.app.locals.database;
const bookingId = await allocateId("booking");
// Within a feature transaction, pass the same session:
const messageId = await allocateId("message", { session });
```

Add each feature schema to `models/index.js` with an explicit collection name.
`createModels(connection)` reuses already registered models on that connection;
never use the global `mongoose.model()` or open a feature-specific connection.
Startup awaits model initialization before requests can arrive. The shared
registry includes counters, accounts, listings and private recovery models.
Feature owners provide the remaining real models.

Counter names are `listing`, `booking`, `conversation`, `message`, `review`,
`itemRequest`, `quickBorrowRequest` and `report`. IDs are positive safe integers;
report formatting is `DS-${await allocateId("report")}`, beginning at DS-101.
Counters are initialized above stored IDs and advance atomically. Seeds call
`reserveIds(sequence, largestIncomingId)` before inserts; it never lowers a counter.
Use unique public-ID indexes on feature models as specified by #197. No document
counts or per-request `max + 1`, and no seeding on ordinary startup.

Fixture-based tests continue to call `createApp({ store })` without opening a
database. This is dependency injection for tests, not a production fallback.

## Explicit demo seeding (#199)

Preview the committed synthetic fixtures without contacting Atlas:

```sh
npm run db:seed -- --dry-run
```

The preview checks field types, IDs, dates, uniqueness and relationships, then
prints collection counts and the model names required for this fixture pack.
It is not a database write or proof that feature schemas are registered.

All required feature models are now registered. Stop backend traffic,
check that `MONGODB_URI` targets the intended shared development database, and run:

```sh
npm run db:seed -- --apply --backend-stopped
```

`--backend-stopped` acknowledges that you have stopped the backend; the script
cannot detect all teammates' running processes. Coordinate the run with the team.
No flags, unknown flags or `--apply` alone refuse to write. There is no reset,
delete, force or credential-import option. Normal startup never imports this code.

The fixture graph uses the real User, Listing, Booking, Conversation, Message,
ItemRequest, QuickBorrowRequest and Review schemas, including the Review model
from #216. Quick Borrow fixtures use the model's supported `open` status.
Every record is validated before seed counters/records are written. A missing
model or incompatible fixture still fails safely; nothing substitutes placeholder
schemas or silently skips related data.

See the [seed integration guide](../docs/design/199-repeatable-seeds.md) for
fixture ownership, validation and rerun behavior. The normal fixture pack leaves
personal saved items/read markers empty and contains no registered credentials.

### Explicit Atlas verification

Normal `npm test` uses synthetic fixtures and does not contact Atlas or email.
For database integration checks, put a separate `TEST_MONGODB_URI` in the ignored
backend settings, using database name `dormshare_test` or `dormshare_test_<suffix>`:

```sh
npm run test:atlas
```

The command refuses missing settings, local MongoDB and non-test database names.
It creates random test collections, verifies concurrent ID allocation, counter
and record persistence after reconnect, transaction rollback and repeatable
initialization, and removes only collections created by that run. It never
drops a database. #200 also checks HTTP validation before Atlas writes, an actual
concurrent duplicate-key conflict, and missing-record responses. An interrupted
run can leave `test198_`, `test200_` or `test199_` collections for manual cleanup.
The six #199 checks use the production Mongoose schemas in isolated collections to
verify real seed inserts, safe reruns, reconnect/counter persistence, identity
protection, transactional rollback and stored offer/booking consistency. These
include all real feature models, including Review, plus isolated saved/read/report
fixtures. Offline tests also apply the normal pack twice with real schema
validation and synthetic database IO; those tests do not replace Atlas checks.
Two additional #199 account checks use the real User, Listing, RecoveryState and
RecoveryLimit schemas. They prove that demo seeding and reruns preserve private
registered accounts, recovery activity, account versions and listing edits, and
that registered/demo identity collisions are rejected. Other feature schemas in
those cases remain explicit test adapters. Before closing #199, record successful
production-schema Atlas checks and a coordinated repeatable seed run against the
intended development database with backend traffic stopped.

## Shared request validation and errors (#200)

Use `express-validator` before any request data is used in a database query or
write. Shared middleware lives in `middleware/validateRequest.js`; see
[the integration guide](../docs/design/200-validation-and-errors.md) for examples
and the response contract. Saved-item POST/DELETE are the first consumers.
Each feature owner supplies their endpoint rules, checks related records and
authorization, and keeps their existing API's success responses and privacy rules.

The frontend API helper already preserves `{ error, errors }` without changes.
Schema validation/casting failures return a safe 400, unique-index races a safe
409, and connection failures/timeouts a safe 503. Raw driver messages, document
values, queries and stack traces are never included. This shared fallback does
not replace pre-write validation or endpoint-specific authorization.

## Add feature routes

Mount feature routers in `app.js` before the final API 404 handler. Read and write
through the feature's MongoDB model from `request.app.locals.database.models`
(or the feature's store in `services/`), and return only records the current
user may see:

```js
const { Booking } = request.app.locals.database.models;
const rentals = await Booking.find({ ownerId: request.currentUserId }).sort({ id: 1 });
response.json(rentals.map((rental) => rental.toJSON()));
```

`request.app.locals.mockDataStore` is only an in-memory fallback for unit tests
without MongoDB (`createMemoryStore`). The running server never loads data from it.

Keep existing field names and ID types. User IDs are strings. Listing and rental
IDs are numbers. Bookings use the `rentals` array and its `borrowerId`, `ownerId`,
`listingId`, `terms`, and `extensionRequest` fields. A missing optional
`quickBorrowRequests` collection becomes an empty array.

`currentUser` verifies optional JWTs and reads the persisted User. Without a
bearer, both identity fields remain unset. Use `requireUser` before every private
route's data loader. Both exports live in `middleware/currentUser.js`. Private
routers can be guarded at their specific app mount. Mixed public/private routers
need per-route guards before any parameter loader. Ownership checks still apply.

## JWT authorization (#202)

Set `JWT_SECRET` in the ignored backend settings to a private random signing
secret of at least 32 UTF-8 bytes. There is no production default. Startup refuses
missing or short settings before connecting to Atlas. Keep the same secret across
backend restarts. Changing it invalidates all existing tokens. Never place it in
frontend settings, source files, logs or issue comments.

Password and local demo sign-in return `{ user, token }`. Tokens use HS256,
issuer `dormshare`, audience `dormshare-web` and a one-hour expiry. Verification
pins the algorithm and checks signature, required claims and expiry. Every
authenticated request loads User and compares `authVersion`. Missing, deleted,
unverified or stale registered identities return 401; database failures remain
safe 503s. Demo identities are always rejected in production.

Public listing reads, public reputation, community rules and health remain
available without signing in. Account/recovery entry points remain public.
Private feature reads and writes require `requireUser`; they never default to
owner-1. The bootstrap allowlists its fields and relationships and never returns
private reports through a general object spread.

The frontend clears its bootstrap on account changes and logout and rejects
stale completions. Browser token storage and refresh restoration remain #203.
The API helper already sends the JWT through its existing bearer header.

Tests use `test/helpers/app.js` to supply synthetic keys and mint real JWTs for
explicit fixture identities. Production has no test-user or bearer bypass.
The Atlas suite adds random `test202_` collections and a fresh process to verify
persisted identity, ownership, exact expiry and reset revocation across servers.

Validation and option values live in `../shared/`. The frontend imports the same
rules through its existing service and option paths.

## Renter dashboard and saved items

These routes use the server's current user. With the shared database (#215),
saved items are stored in the `savedItems` collection through the `SavedItem`
model (`models/savedItem.js`), one row per user and listing with a unique
`{ userId, listingId }` key and no public ID. Saving twice, even at the same
moment, keeps one row and answers 200. A save of a listing that is later paused
is hidden when listing saves and is not deleted. `GET /api/rentals/mine` reads the
borrower's bookings from the `Booking` model, with `listingTitle` from the
`Listing` model. Fixture tests without these models keep using the shared mock
listings and rentals, with saves kept in memory per user.

Bookings made by accepting a chat offer still go to the shared mock store until
#211, so they do not appear in `/api/rentals/mine` yet. Run `npm run test:atlas`
with `TEST_MONGODB_URI` set to check persistence in a dedicated test database
(`test-atlas/savedItems.test.js`).

| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/rentals/mine` | Rentals for the current borrower, with a `listingTitle` field |
| GET | `/api/saved-items` | The current user's saved listings that are still published |
| POST | `/api/saved-items` | The saved listing, with 201 for a new save or 200 if already saved |
| DELETE | `/api/saved-items` | 204, including when there is no matching save |

POST and DELETE accept a JSON body such as `{ "listingId": 5 }`. Invalid IDs
return 400. POST returns 404 for missing or unpublished listings and 403 for
the current user's own listings. DELETE can remove a save even if the listing
is unavailable. Frontend integration remains in #120.

## Owner listing routes

`routes/ownerListings.js` handles #106 under `/api/listings`:

| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/listings/mine` | Current owner's listings in every status |
| POST | `/api/listings` | Created draft listing, status 201 |
| PUT | `/api/listings/:id` | Updated listing |
| PATCH | `/api/listings/:id/status` | Listing with updated status |

POST and PUT require `title`, `category`, `description`, `price`, and
`rentalTerms`. Text fields must not be blank. Category must match the shared
options. Price must be a finite number of zero or more. Strings such as `"5"`
are not accepted as prices. PUT replaces all five editable fields.

The server assigns IDs, owner IDs, placeholder images, and the initial draft
status. POST and PUT ignore other submitted fields. PATCH changes only status
and accepts `draft`, `published`, or `paused`.

Edits and status changes return 404 for a missing listing and 403 for another
owner's listing. Invalid details or status values return 400 without changing
the records. Successful changes remain in the shared store until restart.

Frontend integration remains in #108.

## Owner dashboard route

`GET /api/owner/dashboard` handles #110 and returns:

```js
{
  summary: { totalRentals, activeRentals, recordedIncome },
  rentals: [{ ...rental, listingTitle, borrowerName }]
}
```

Only rentals owned by `request.currentUserId` appear in the response. Rentals
where that user is only the borrower do not count. The summary covers all of the
owner's rentals, even when filters narrow the rows. `activeRentals` includes
`active` and `extension_requested`, since the item is still on loan.
`recordedIncome` sums completed rental prices and rounds to cents.

Optional query parameters:

- `search`: Trimmed, case-insensitive text matching the listing title, borrower
  name, or borrower ID. Blank text has no effect.
- `status`: `all` by default, or one exact value from the shared rental statuses.
  Search and status filters apply together.

Unknown, repeated, or bracketed parameters and invalid statuses return 400 with
`{ "error": "Invalid dashboard filters." }` before loading data.

Rows preserve their stored order and all rental fields. Missing listings display
`Listing unavailable`; missing users display their borrower ID. Fallback labels
do not count as names when searching. The route does not change shared records.
Frontend integration remains in #112.

## Public listing routes

- `GET /api/listings` returns published listings in their stored order. The
  optional `search` matches title and description with a case-insensitive
  substring search. The optional `category` accepts an exact shared category.
  Omit either filter or pass an empty value to leave it unset. Repeated
  `search` or `category` parameters and invalid categories return 400.
- `GET /api/listings/:id` returns a published listing. Unknown, draft, and
  paused listings return 404.

The owner router is mounted first so `/api/listings/mine` continues to return
the current owner's listings in every status. Both routers use the same store.
Frontend integration remains in #117.


## Reporting routes

`routes/reports.js` handles #118 under `/api/reports` and `/api/community-rules`.
With the shared database (#218), reports are persisted in the `reports`
collection through the Report model and shared `report` counter. Related
bookings, listings and conversations are validated against MongoDB before
writing. Numeric references are serialized as strings in API responses.
Fixture tests retain the shared-store adapter. Community rules remain static.

| Method | Path | Response |
| --- | --- | --- |
| POST | `/api/reports` | Created report with status `awaiting moderator review`, status 201 |
| GET | `/api/reports/:id` | One report, for the user who filed it only |
| GET | `/api/community-rules` | `[{ id, title, body }]`, the three community rules |

POST accepts a JSON body such as
`{ "reason": "Damage", "description": "Cracked screen.", "rentalId": 101 }`.

- `reason` must be one of `reportReasons` in the shared options: `Damage`,
  `Missing item`, `Unsafe listing`, or `Other`.
- `description` must be non-blank text of at most 2,000 characters after
  trimming. `imageName` is optional text and defaults to an empty string. It must
  be a plain file name of at most 255 characters, with no `/`, `\`, `<`, `>` or
  control characters.
- `rentalId`, `conversationId` and `listingId` are optional. Each must be text or
  a whole number, and `null` or an empty string means "not given". Any other
  type, such as an object, array or boolean, returns 400.
- A rental is attached only if the current user is its owner or borrower. A
  conversation is attached only if the current user is a participant. Unknown
  records and other people's records both return 400, so ids can't be probed.
- The listing is taken from the attached rental or conversation. A `listingId`
  sent on its own must be published or belong to the current user. When more
  than one of `rentalId`, `conversationId` and `listingId` is sent, they must all
  be about the same listing, or the request returns 400.
- Invalid details return 400 `Invalid report details.` without creating a report.

The server assigns the report ID (`DS-101`, `DS-102`, ...), reporter, status and
creation time. Other submitted fields are ignored.

GET `/api/reports/:id` returns 404 for an unknown ID and for another user's
report, using the same response for both. Frontend integration remains in #121.

## Booking routes

`routes/bookings.js` handles #91 under `/api/bookings`. With the shared database
(#207), bookings are stored in the `bookings` collection through the `Booking`
model (`models/booking.js`) and get their IDs from the `booking` counter. Fixture
tests without a database still use the shared `rentals` array.

Until the other features migrate, routes that read the shared `rentals` array
(reviews and anything else not yet migrated) don't see bookings stored in
MongoDB. Extensions, extension decisions and cancellations (#208) are stored the
same way, as conditional updates on the booking's current status.

| Method | Path | Response |
| --- | --- | --- |
| POST | `/api/bookings` | Created booking with status `requested`, status 201 |
| GET | `/api/bookings/requests` | Requested bookings waiting on the current owner |
| GET | `/api/bookings/:id` | One booking, for its owner or borrower only |
| PATCH | `/api/bookings/:id/status` | Booking with status `confirmed` or `declined` |

POST accepts a JSON body such as
`{ "listingId": 2, "startDate": "2026-12-01", "endDate": "2026-12-04", "message": "Hi!" }`.

- `listingId` must be a positive integer for a published listing. Missing,
  draft, and paused listings return 404. Booking your own listing returns 400.
- `startDate` and `endDate` must be real calendar dates in `YYYY-MM-DD` form,
  with `endDate` after `startDate`. The total is `days × pricePerDay`, rounded to
  cents, where `days` is `endDate − startDate`.
- `startDate` cannot be in the past. The frontend should block dates before the
  viewer's local today. The server cannot see the viewer's time zone, so it
  accepts any date that is today somewhere (from UTC−12) and returns 400 for
  dates that are already past everywhere.
- `message` is optional text and defaults to an empty string. Other types
  return 400.
- A total too large to store returns 400 without changing the rentals.

The server assigns the ID, owner, borrower, status, price terms, total, and
creation date. Other submitted fields are ignored.

GET `/:id` returns 403 for bookings the current user is not part of. PATCH
`/:id/status` accepts `{ "status": "confirmed" }` or `{ "status": "declined" }`,
returns 403 for anyone but the owner, and 409 if the booking was already
answered. Unknown booking IDs return 404. Frontend integration remains in #93.

Decisions are conditional updates on the booking's current status, so two
competing answers (two tabs, a double click) can't both succeed: one gets 200 and
the other 409.

A listing can't be double-booked. `confirmed`, `active` and `extension_requested`
bookings hold their dates (`endDate` is exclusive, so a booking may start on the
day another is returned). A new request that overlaps one of them returns 409,
and so does confirming a request whose dates have since been taken.

Confirming a request and approving an extension are the two changes that make a
booking hold dates. With the database, each runs as one MongoDB transaction that
first bumps the listing's document in the internal `bookingLocks` collection,
then checks for an overlap and writes. Two of these for the same listing can't
run at the same time: MongoDB aborts one, it is retried after the other commits,
and it then sees the other's dates. So an overlap is never saved, a refused
change is never visible to anyone, and nothing has to be undone. Atlas runs as a
replica set, which transactions need.


## Extension and cancellation routes

The same router handles #95 and #99. Unknown booking IDs return 404.

| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/bookings/extension-requests` | Pending extensions waiting on the current owner |
| POST | `/api/bookings/:id/extensions` | Booking with status `extension_requested`, status 201 |
| PATCH | `/api/bookings/:id/extensions` | Booking back to `active`, with the extension approved or declined |
| POST | `/api/bookings/:id/cancel` | Booking with status `cancelled` |

POST `/:id/extensions` accepts `{ "newEndDate": "2026-12-10" }`. Only the
borrower can ask (403 otherwise), and only for an `active` booking (409
otherwise, including while another extension is pending). `newEndDate` must be
a real calendar date after the current `endDate` and not already past, using
the same "today" rule as booking. The booking gets
`extensionRequest: { newEndDate, status: "pending" }`.

PATCH `/:id/extensions` accepts `{ "approve": true }` or `{ "approve": false }`.
Only the owner can answer (403), and only a pending request (409). Either way the
booking returns to `active`, and `extensionRequest.status` becomes `approved` or
`declined`. Approving moves `endDate` to `newEndDate` and adds
`days × daily rate` to `totalPrice`. The daily rate is the agreed
`terms.pricePerDay`; if that is missing or not a valid amount, it falls back to
the listing's current price, like the frontend `dailyRate()`. If neither is
usable, approving returns 409 without changing the booking (declining still
works). A total too large to store returns 400 without changing the booking.

The extra days must be free: asking for or approving an extension that runs into
another `confirmed`, `active` or `extension_requested` booking of the same
listing returns 409 without changing anything. Approval takes the same
per-listing transaction as confirming a request (see above), so a booking
confirmed for those days at the same moment and the approval can't both succeed.

Each extension request starts a new cycle (`extensionSequence`). Requests and
decisions are conditional on the cycle, return date and
pending request they were made for, so a delayed answer to an earlier cycle gets
409 and leaves a newer request, its dates and its price unchanged.

POST `/:id/cancel` takes no body. Before pickup, the borrower can withdraw a
`requested` booking, and either person can cancel a `confirmed` one. Owners
decline requests with PATCH `/:id/status` instead, so the owner cancelling a
`requested` booking returns 409. Active, completed, declined, and cancelled
bookings return 409. People outside the booking get 403. If the booking changes
between loading and cancelling (picked up, declined, cancelled in another tab),
the cancel returns 409 and nothing is overwritten.

Frontend integration remains in #97 and #100.

## Conversation routes

`routes/conversations.js` handles #102 under `/api/conversations`:

| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/conversations` | Current user's conversations, newest message first |
| POST | `/api/conversations` | Started (201) or existing (200) conversation |
| GET | `/api/conversations/:id` | One conversation with all its messages |
| GET | `/api/conversations/:id/participants` | The two public `{ id, name }` directory records |
| POST | `/api/conversations/:id/reference` | Resolved draft source card; sends nothing |
| POST | `/api/conversations/:id/messages` | Created text message, status 201 |
| POST | `/api/conversations/:id/offers` | Created pending offer, status 201 |
| POST | `/api/conversations/:id/offers/:messageId/accept` | `{ offer, booking }` with a confirmed booking, status 201 |
| POST | `/api/conversations/:id/offers/:messageId/decline` | Declined offer |

POST accepts `{ "text": "..." }`. The text is trimmed and must not be empty;
otherwise the route returns 400. The server sets the message `id`, `senderId`,
`type`, and `sentAt`, and ignores those fields in the body. Message IDs are
unique across all conversations.

Unknown conversations return 404. Conversations the current user is not part of
return 403. Runtime messages persist in Atlas. The fixture-test store is in memory.

Offers accept `{ "totalPrice": 18, "startDate": "2026-12-01", "endDate": "2026-12-04" }`.
`totalPrice` must be a number of 0 or more and is rounded to cents. Dates follow
the booking rules: real `YYYY-MM-DD` dates, `endDate` after `startDate`, and no
start date in the past. Invalid offers return 400. A new offer marks any pending
offer in the conversation as `countered`.

Only the other participant can accept or decline a pending offer. Your own offer
returns 403, an unknown or text message ID returns 404, and an offer that is no
longer pending returns 409. Accepting adds a `confirmed` booking to the shared
`rentals` array with the same fields as `POST /api/bookings`, using the offer's
dates and total. The borrower is the participant who does not own the listing.
Accepting returns 409 if the offer's dates have passed or the listing is no
longer published.

`POST /api/conversations` accepts `{ "listingId": 5, "participantId": "student-2", "text": "Is it free?" }`
and opens the chat between the current user and that student about the listing,
reusing an existing one. `text` is optional. A student can message the owner of a
published listing, and either person in a booking can message the other about
that listing even if it is no longer published. Anything else returns 403. Messaging
yourself or invalid input returns 400, and an unknown listing or student returns 404.

Message and offer creation lives in `services/conversations.js`, shared with item
request responses, so both create messages the same way.

### Direct chats and reference cards (#253)

Omit `listingId` and pass `{ "participantId": "student-2", "reference":
{ "type": "quick", "id": 1 } }` to open/reuse a direct chat with that request's
actual requester. `item` requests work the same way. Direct chats have
`listingId: null` and cannot create rental offers. Opening a source button does
not send a message; the legacy optional first `text` remains API-compatible.

Text/offer requests may include `reference: { type, id }`, where type is `listing`,
`quick` or `item` and id is a positive safe integer JSON number. The server checks
source ownership and availability; supplied presentation/private fields are
rejected. Only identity is stored. Reads resolve title/link/image while available,
or `{ type, id, available: false }` without those details otherwise. The draft
preview endpoint accepts the same identity and may return that unavailable state.

Item-response submissions add JSON boolean `includeReference` (default true).
Set false when removing the draft card. Ordinary text replies omit `reference`.
See [the #253 design and verification gates](../docs/design/253-message-references.md).

## Item request routes (#105)

`routes/itemRequests.js` handles #105 under `/api/item-requests`:

| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/item-requests` | Open requests, newest first |
| GET | `/api/item-requests/:id` | One request, open or closed |
| POST | `/api/item-requests` | Created open request, status 201 |
| POST | `/api/item-requests/:id/responses` | `{ request, conversation }`, status 201 |
| PATCH | `/api/item-requests/:id/close` | Closed request |

The open list uses `getOpenItemRequests()` from `services/itemRequests.js`, the
same helper as the requests board.

POST accepts `itemName`, `neededBy`, `neededUntil`, `approximateArea`, and
optional `targetPrice` and `details`. Text is trimmed. Dates are real
`YYYY-MM-DD` dates, `neededBy` is not in the past, and `neededUntil` is after
`neededBy`. `targetPrice` is null or a number of 0 or more, rounded to cents.
Invalid requests return 400 with `{ error, errors }`, where `errors` maps each
field to the same message the create form shows. The server sets the ID,
requester, status, responses, and creation time.

Responses accept `{ "listingId": 4, "message": "I have one.", "totalPrice": 12 }`.
Send a message, an offer, or both. The listing must be one of your published
listings. The route continues your conversation with the requester about that
listing, or creates one, then adds the message and an offer for the request's
dates. The response records the IDs of the messages it sent. Your own request
returns 403, a closed request returns 409, and an offer after the request's dates
have passed returns 409. Other invalid input returns 400.

Only the requester can close a request (403), and closing it twice returns 409.
Unknown request IDs return 404. Frontend integration remains in #109.

Only the requester sees every entry in `responses`. Other students see just their
own responses, so they can't tell who else replied. Text is limited after
trimming: `itemName` and `approximateArea` to 100 characters, `details` and a
response `message` to 1000. Longer text returns 400.

## Quick Borrow and requests board routes (#114, #213)

`routes/quickBorrow.js` and `routes/requestsBoard.js` use `services/quickBorrow.js`.
With the shared database (#213), Quick Borrow requests are stored in the
`quickBorrowRequests` collection through the `QuickBorrowRequest` model
(`models/quickBorrowRequest.js`) and get their IDs from the `quickBorrowRequest`
counter. Fixture tests without that model keep using the shared mock store.
The model keeps the response shape below (`id`, ISO `createdAt`, YYYY-MM-DD
`neededBy`) and never returns `_id` or `__v`. Requests are validated before any
write, and the requester always comes from the signed-in user.

The requests board reads Quick Borrow requests from that store. Item requests
still come from the shared mock store until #212, and the demo bootstrap
(`GET /api/mock-data`) still returns fixture quick requests until #219 removes it.
Run `npm run test:atlas` with `TEST_MONGODB_URI` set to check persistence in a
dedicated test database (`test-atlas/quickBorrow.test.js`).

| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/quick-borrow` | Every Quick Borrow request, newest first |
| POST | `/api/quick-borrow` | Created request with status `open`, status 201 |
| GET | `/api/requests-board` | Quick Borrow and open item requests for one board tab, newest first |

A Quick Borrow request looks like this:

```json
{
  "id": 3,
  "requesterId": "owner-1",
  "itemName": "Stapler",
  "neededBy": "2026-12-01",
  "neededTime": "14:30",
  "borrowDuration": "20 minutes",
  "approximateArea": "Library",
  "details": "Just for one form.",
  "status": "open",
  "createdAt": "2026-11-20T15:00:00.000Z"
}
```

POST accepts `{ "itemName", "neededBy", "neededTime", "borrowDuration", "approximateArea", "details" }`.
`itemName`, `borrowDuration`, `approximateArea`, and `details` must be non-empty
text and are trimmed. `neededBy` must be a real `YYYY-MM-DD` date. `neededTime` is
optional text and defaults to an empty string. Anything else returns 400. The
server sets `id`, `requesterId` (the current user), `status`, and `createdAt`, and
ignores those fields in the body.

GET `/api/requests-board` takes an optional `type` query: `all` (the default),
`quick`, `item`, or `mine`. Each request in the response has `type` set to
`quick` or `item`. `mine` returns only the current user's requests, and every
other type returns only other people's. `quick` and `item` limit the list to one
kind, and item requests are included only while `open`. Only the requester sees
every entry in an item request's `responses`; other students see just their own. Any other `type` returns
400. The board only reads item requests. Creating and answering them is not part
of these routes.

`GET /api/mock-data` hides other students' item request responses too, like the
board. It is the demo bootstrap, so it still returns the rest of the shared data
(other people's conversations and bookings) in full until the frontend stops
loading it.

The Quick Borrow form posts to `POST /api/quick-borrow` and the requests board
loads `GET /api/requests-board`. The item request pages use `/api/item-requests`
(#109), so the board shows every request from the server.


## Handoff routes (#113)

`routes/handoff.js` handles pickup and return under `/api/handoff`. With the shared
database (#209) it reads and saves bookings through the same Booking stores as
`routes/bookings.js`, so pickup and return work for bookings stored in MongoDB.

| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/handoff/:rentalId` | The rental, with `pickupCheck` and `returnCheck` once they exist |
| POST | `/api/handoff/:rentalId/pickup` | Rental with status `active` and a `pickupCheck` |
| POST | `/api/handoff/:rentalId/return` | Rental with status `completed` and a `returnCheck` |

The rental has the same fields as `POST /api/bookings`. Pickup adds `pickupCheck`
and return adds `returnCheck`, each shaped like this:

```json
{
  "condition": "Minor wear",
  "accessoriesComplete": true,
  "notes": "Small scratch.",
  "confirmedBy": "owner-1",
  "confirmedAt": "2026-11-20T15:00:00.000Z"
}
```

POST accepts `{ "condition": "As described", "accessoriesComplete": true, "notes": "..." }`.
`condition` is required and must be `As described`, `Minor wear`, or `Damaged`.
`accessoriesComplete` must be true or false and defaults to false. `notes` must be
text, is trimmed, defaults to an empty string and may be at most 1000 characters.
The server sets `confirmedBy` and `confirmedAt`. Invalid bodies return 400 before
anything is written. The Booking model also checks the condition, note length,
timestamp, and that pickup is confirmed by the borrower and the return by the owner.

Only the borrower can confirm pickup, and only for a `confirmed` rental. Only the
owner can confirm the return, and only for an `active` rental. The wrong person
gets 403 and any other status gets 409, so confirming twice returns 409. Unknown
rental IDs return 404, and people outside the rental get 403 on every route,
including GET. Checks run in this order: rental (404, 403), body (400), role (403),
status (409).

Each check is saved in the same conditional update as its status change
(`confirmed` -> `active` with `pickupCheck`, `active` -> `completed` with
`returnCheck`), and only if no check of that kind exists yet. So two confirmations
at the same moment, or a pickup racing a cancellation, can't both be saved: one
gets 409. Fixture tests without a database keep using the shared store.
The frontend pickup and return screen uses these routes (#111).


## Reviews and reputation routes (#96)

`routes/reviews.js` handles reviews. With the shared database (#216), reviews are
stored in the `reviews` collection through the `Review` model (`models/review.js`)
with IDs from the `review` counter, and bookings come from the same Booking stores
as `routes/bookings.js`. Fixture tests without a database use the shared mock-data
store. `services/reviews.js` hides the difference.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/users/:id/reputation` | Public user reputation |
| GET | `/api/bookings/:id/review` | Current user's review for a booking |
| POST | `/api/reviews` | Create a review for a completed booking |

### Reputation

Returns `{ user, reviews, averageRating }`.

Reviews are sorted by descending ID. `averageRating` is the mean of
`overallRating`, or `null` when no reviews exist. Unknown users return 404.

Public profiles expose only ID, display name and optional completed rental count.
Registered and demo accounts use their chosen `displayName`, with a legacy
`name` fallback and "DormShare student" only when neither name is usable. Emails,
credentials, verification/recovery state and session versions remain private.
With the database, the user comes from the public User directory (ID and display name only) and the completed rental
count is counted from stored bookings.

### Booking review

Returns the current user's review, or JSON `null` if none exists.

Only booking participants may access this endpoint. Unknown bookings return
404 and other users receive 403.

### Submit review

POST accepts:

```json
{
  "bookingId": 101,
  "communicationRating": 5,
  "itemCareRating": 4,
  "overallRating": 5,
  "comment": "Great exchange."
}
```

The booking must be completed, and the current user must be its owner or
borrower. Each participant may submit one review per booking.

Ratings must be integers from 1 to 5. Comments are optional and limited to
500 characters after trimming. The server assigns the review ID, reviewer,
reviewed participant and creation date.

Invalid input returns 400, unknown bookings 404, nonparticipants 403,
and incomplete bookings or duplicate reviews 409.

The body is validated before anything is written. With the database, the unique
`{ bookingId, reviewerId }` index enforces one review per participant per booking,
so two submissions at the same moment (two tabs, a double click) save one review and
the other gets 409. The Review model also checks the ratings, comment length, date,
and that nobody reviews themselves. Notifications read reviews
from the same store, so a saved review marks the rental as reviewed.

These private routes require JWT authentication and have no default identity.

Frontend integration belongs to Issue #98.

## Account and sign-in routes (#92, #201, #239)

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/api/auth/signup` | Create an account with a valid email address |
| POST | `/api/auth/verify` | Verify a six-digit emailed code |
| POST | `/api/auth/resend-verification` | Request another verification email |
| POST | `/api/auth/login` | Sign in with email and password |
| GET | `/api/users/me` | Get the signed-in profile |
| PUT | `/api/users/me` | Update display name and campus area |


Signup accepts `{ fullName, email, password }` and returns
`{ user, verification: { delivery, retryAfterSeconds } }` with status 201.
`delivery` is `sent` or `failed`. No code or session token is returned. If mail
fails after creation, the account remains available for verification and resend.
Duplicate emails return 409 and never replace credentials.

Verification accepts `{ email, code }` and returns `{ user }`.
Codes expire after 15 minutes. Five wrong attempts exhaust the active code.
Successful verification is single-use. Invalid, expired, exhausted and reused
codes return the same safe 400 error.

Resend accepts `{ email }` and returns a generic 202 confirmation for unverified,
verified and unknown addresses, including provider delivery failure. It does not
recreate accounts or wait for provider delivery based on account status. Work is
accepted before the response and runs with bounded private delivery leases.
Every accepted request holds one public capacity reservation for 25 seconds,
including unknown and already verified addresses. Those reservations remain
occupied after delivery succeeds, fails or requires no email. The public pool
allows twenty reservations. Private email leases are separately limited to
twenty and cannot change the generic resend response when they fill up.
Allow 60 seconds between sends and at most five sends per
hour per address. Shared IP limits allow 20 send attempts per hour and ten
verification attempts per 15 minutes. A 429 includes `Retry-After`.
Login accepts `{ email, password }` and returns `{ user, token }`.
Unverified accounts cannot log in (403); invalid credentials return 401.


Protected requests use `Authorization: Bearer <token>`.
Profile updates accept `{ "displayName": "Student", "campusArea": "Washington Square" }`.

Registration, signup verification, profile updates and passwords now use the
private User model on the shared Atlas connection. Emails are normalized and
protected by a partial unique index. Passwords use salted scrypt hashes. Only
HMAC code digests and private verification deadlines, attempts and request
revisions are stored. Public responses omit all credential and verification
metadata. Shared VerificationLimit records keep send limits and bounded delivery
leases across processes. User records never have a code-expiry TTL index.

Accounts survive backend restarts. JWTs remain valid until expiry across restarts
when the signing secret and account version stay the same. Password resets change
the account version and revoke earlier JWTs. All private feature routes require
an authenticated identity. Signup sends its six-digit code through the same
Brevo adapter and sender settings used for password recovery. A failed resend
preserves the current code and attempt count. Delayed delivery cannot replace a
newer code or restore verification state after success. Password reset preserves
a valid signup code and does not verify an account.

Sample identities must already exist as `kind: demo` User records. The local
sample-login endpoints never import users from Mockaroo or authorize a missing
identity. Contribute password-free User fixtures through #199's shared seed
framework. Normal startup never seeds. Production rejects sample sessions and
disables sample login. Registered accounts cannot be opened through that path.

Unmigrated feature routes receive only a safe User directory from
`services/accountDirectory.js`. Existing feature arrays remain shared during
their migrations. Private User documents never enter the mock store. Remove
this bridge when #219 removes the runtime mock bootstrap.

The repository selects its fixture adapter only in database-free test apps.
Production startup injects the shared User model; an incomplete database registry
fails rather than silently falling back to in-memory account storage.

`npm run test:atlas` includes isolated account checks in randomly named
`test201_` collections, including a fresh backend process for login/profile
persistence. Use only the dedicated test database documented above. All recovery
tests capture email through synthetic adapters. They send no live email.

The twelve #239 Atlas checks use random `test239_` collections. They verify code
expiry, attempt limits, resend cooldown, single use across connections, failed
and overlapping deliveries, fresh-process verification, password-change
preservation, equal admission capacity across account classes and compatibility
with older control records. See the
[signup interface](../docs/design/239-signup-email-interface.md) for the contract.

Deploy the updated frontend and backend together because signup no longer returns
`demoCode`. Existing verified accounts and passwords remain unchanged. Previously
unverified accounts can request a new emailed code from the verification page.
Their old on-screen codes are not accepted by the new public verification route.


## Password recovery (#139, #204)

Password writes now use the account repository and atomically increment
`authVersion`. Signup verification state is preserved and existing sessions are
revoked. Private RecoveryState and RecoveryLimit records preserve codes, reset
permissions, attempts and admission bounds across backend restarts and instances.
Proof consumption, the password write and authVersion increment share one Atlas
transaction. Failed transactions leave the proof usable.

Keep these settings in the backend environment only:

```dotenv
BREVO_API_KEY=
RECOVERY_FROM=
RECOVERY_FROM_NAME=DormShare
RECOVERY_SECRET=
```

Use a Brevo API key and a sender mailbox verified in that account. Never put
the key in a `VITE_` setting or commit private environment files. Generate a
separate random RECOVERY_SECRET containing at least 32 UTF-8 bytes and configure
the same value on every backend using this database. Keep it stable across
restarts. Signup uses separate HMAC domains with the same stable private key.
Rotating it invalidates outstanding recovery and signup codes. Missing or invalid
mail configuration returns a safe 503 for recovery, signup and verification.
Existing verified accounts can still log in. Brevo requests use HTTPS, a
ten-second timeout, and no automatic retry.

| Method | Endpoint | Body |
| --- | --- | --- |
| POST | `/api/auth/forgot-password` | `{ email }` |
| POST | `/api/auth/verify-reset-code` | `{ email, code }` |
| POST | `/api/auth/reset-password` | `{ resetToken, password }` |

A valid email request receives the same 202 confirmation for registered and
unknown addresses. An emailed eight-digit code expires after 15 minutes. Five
wrong submissions exhaust that code without locking the account. Correct proof
consumes the code and returns a single-use reset permission that expires after
five minutes. It cannot authenticate other account requests.

The password must follow the existing 8-128 character rule. A successful reset
keeps the user and verification state, revokes that user's sessions, and sends
a separate password-change notice. It does not sign the user in. Atlas stores
only private digests, captured credential versions and bounded limit metadata.
Usable codes and reset permissions appear only in delivery and the immediate
proof response. Recovery never reads or writes a public outbox.

Email requests are limited per address and direct socket IP. Verification and
reset share an IP attempt limit. Delivery work and metadata are bounded. See
the [recovery design](../docs/superpowers/specs/2026-11-21-account-recovery-design.md)
for exact limits and delivery ordering rules. A recipient-specific delivery
failure does not change the public confirmation. Notice failure cannot undo a
password change.

Recovery uses the shared connection and initializes only its private models and
indexes. It never seeds accounts. Expiry is checked during each transition;
asynchronous TTL cleanup cannot extend a code or proof. A separate permanent
control record serializes short recovery transactions for exact shared capacity
bounds. Account lookup, password hashing and mail stay outside those transactions.
Public admission reservations last twenty-five seconds even after jobs finish;
private job leases are separately bounded. A fifteen-second job deadline cancels
native account reads and provider requests before their forty-five-second lease
expires. Resource leases use wall time independently of the permission clock.
Code history and address/IP windows
survive active permission expiry. Database-backed apps never fall back to the
fixture recovery Maps when configuration or models are missing.

`npm run test:atlas` adds seventeen #204 cases using random `test204_` collections,
synthetic mail and a fresh-process helper. They cover restart and cross-instance
proofs, limits, expiry, concurrent consumption, rollback, stale delivery, private
storage and JWT revocation. See the [persistence plan](../docs/design/204-recovery-persistence.md).

Local use needs no public app URL: read the code from the email and enter it
in the running app. Public deployment still needs HTTPS. Normal automated
tests inject a private capture adapter and synthetic data. They do not contact
Brevo or require an inbox. Any live email check needs an agreed recipient and
send approval.

## Notifications API (#101)

Notifications are derived for the current user and are never stored; only the
read markers are. With the shared database (#217), read state is kept in the
`notificationReads` collection through the `NotificationRead` model
(`models/notificationRead.js`): one row per user and notification key, with a
unique `{ userId, notificationId }` index and no public ID. Marking the same
notification twice, even at the same moment, keeps one row. Marking unread
deletes the row. Read-all marks only the notifications the user can see right
now. Without the model (fixture tests), markers stay in memory per user and
reset when the backend restarts.

With the Booking and Listing models, rental notifications are built from the
user's stored bookings and listing titles. Reviews still come from the shared
store until #216, and bookings made by accepting a chat offer still live in the
shared store until #211, so they do not notify yet. Chat notifications come from
the persisted conversations (#210). Run `npm run test:atlas` with
`TEST_MONGODB_URI` set to check persistence in a dedicated test database
(`test-atlas/notifications.test.js`).

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/api/notifications` | List current-user notifications |
| PATCH | `/api/notifications/:id` | Set `{ "isRead": true }` or `false` |
| POST | `/api/notifications/read-all` | Mark current-user notifications read |

GET returns notifications containing `id`, `title`, `message`, `to`,
`category`, `priority`, `createdAt`, and `isRead`. Results are ordered by
priority, then available timestamps. Message timestamps come from `sentAt`;
rental notifications use available rental creation timestamps. Older
rentals without a timestamp return `createdAt: null`.

PATCH rejects invalid `isRead` values with 400 and notifications unavailable
to the current user with 404. Read and unread updates do not affect other
users. Notification identities distinguish repeated extension requests.

## Sample-user sign-in

For local testing with the seeded sample users, rentals and chats, add
`DEMO_LOGIN_ENABLED=true` to your private `back-end/.env`, then restart the
backend. Open Sign in and use **Try a demo account** to select a sample user.
The selector shows that user's borrowed-rental and conversation counts.

The feature is disabled by default. It is always disabled when
`NODE_ENV=production`, even if the flag is set. No frontend environment file is
needed. Registered accounts cannot be opened through demo sign-in and still
require their normal password and verification flow.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/api/auth/demo-users` | Minimal seeded-user IDs, names, and activity counts |
| POST | `/api/auth/demo-login` | Accept `{ "userId": "owner-1" }` and return a normal session |

Both routes return 404 when disabled. Demo sessions use the selected seed ID,
so existing rental, chat, listing, and request ownership checks still apply.
Demo profiles are labeled as sample accounts and cannot be edited. Other
sample actions change shared in-memory data until the backend restarts.

After building the frontend, browser checks can be run without provider keys
or real emails:

```sh
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs \
PLAYWRIGHT_BROWSER=chromium node --test scripts/demo-access.browser.mjs
```

Run this from the repository root. Use `PLAYWRIGHT_BROWSER=webkit` for WebKit.
The suite covers supplied images, broken-image fallback, sample-user sessions,
normal password login, retries, and narrow layouts using synthetic data.

## Tests

```sh
npm test
npm run test:coverage
```

Use Mocha and Chai. `createApp({ store })` with
`createMemoryStore(mockData())` runs the routes on in-memory fixtures without
MongoDB. `test/fixtures.js` supplies related example records.

`startTestServer(app)` in `test/helpers/server.js` starts a loopback server on an
available port. It returns `baseUrl` and an async `close()` function. Call
`close()` from the suite's cleanup hook.

The coverage script includes `app.js`, `startServer.js`, shared errors, middleware,
routes, database helpers, models and seed modules. Atlas integration tests remain a separate
explicit command.

### Listing date availability (#302)

Owners can replace their unavailable date ranges with
`PUT /api/listings/:id/availability`, body
`{ "unavailableDates": [{ "startDate": "2031-01-10", "endDate": "2031-01-15" }] }`.
Dates are pickup-inclusive and return-exclusive. Empty arrays remove owner blocks.
The backend validates dates/limits/unknown fields, checks ownership and rejects
conflicts with existing held bookings. Changes use the same transaction lock as
booking confirmation, chat acceptance and extension approval.

`GET /api/listings/:id/availability` returns published listings' owner-blocked and
booked ranges with a `reason` only; it exposes no renter or booking identifiers.
See [date availability](../docs/design/302-date-availability.md) for boundary rules,
calendar behaviour and the dedicated Atlas regression check.
