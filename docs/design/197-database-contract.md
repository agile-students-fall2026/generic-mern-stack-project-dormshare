# Sprint 3 database and API contract

Review draft for #197, based on `master` at `7920905`. This is the shared
implementation contract proposed for peer review, not a completed database
migration. It resolves the ID and sample-account choices raised in PR #222.
Feature owners implement their models and routes after this contract is reviewed.

## Ownership and boundaries

| Owner | Models and integration |
| --- | --- |
| Sheharyar | Shared schema contract (#197), connection/model registration and ID allocation (#198), seed framework (#199), validation/error conventions (#200) |
| Hassan | User and private account fields (#201), JWT middleware (#202), browser session restoration (#203), recovery/limit records (#204) |
| Omer | Listing (#205–#206), owner dashboard queries (#214), Report (#218) |
| Aayan | Booking, extension and handoff subdocuments (#207–#209), Review (#216) |
| Yutong | Conversation and Message, including offers (#210–#211), ItemRequest (#212), shared mock-bootstrap removal (#219) |
| Samuel | QuickBorrowRequest (#213), SavedItem (#215), NotificationRead (#217), combined verification/documentation (#220) |

There is one Booking model, used by regular rental requests, chat offer acceptance,
handoff, dashboards, reviews and notifications. The API calls it a booking; old
fixture/bootstrap data calls the collection `rentals`. Use MongoDB collection
`bookings` and retain existing API paths and response fields. Do not create a
second rental model or separate booking store for offers.

## IDs, references and serialization

Keep the existing public ID types. MongoDB `_id` is an internal ObjectId; API
serializers return the explicit `id` field and never expose `_id` or `__v`.
Mongoose's built-in string `id` virtual must not replace our explicit ID field.
The internal Counter document is the exception: its `_id` is the sequence name.

| Entity or value | Public/storage type | Example or rule |
| --- | --- | --- |
| User | String | Preserve `owner-1`, `student-2` and registered `account-*` IDs |
| Listing, Booking, Conversation | Positive safe integer Number | Preserve existing sample IDs |
| Message (text and offer), Review | Positive safe integer Number | Message IDs are globally unique across conversations |
| ItemRequest, QuickBorrowRequest | Positive safe integer Number | Separate ID sequence per entity |
| Report | String | Preserve `DS-101` format, backed by a numeric sequence |
| Notification | Derived String | Preserve current event keys such as `message-1-2` |
| SavedItem, NotificationRead | No new public ID | Identified by their unique compound keys |

Relationship fields store public IDs in the target entity's type, not ObjectIds.
For example, `Booking.listingId` is a Number and `Booking.borrowerId` is a String.
Queries join on `id`, not `_id`. Use explicit queries/aggregation or virtual
population with `localField`/`foreignField: id`; ordinary ObjectId population is
not the reference convention. Mongoose does not enforce foreign keys: services
must verify referenced records and permissions before writing.

URL parameters arrive as strings. Validate the expected format/range before
converting numeric IDs. Body fields retain their existing contracts: booking and
saved-item `listingId` must be a JSON number, not a numeric string. Preserve
existing review/report inputs that accept digit strings, then normalize internally.
Never apply unrestricted `Number()` coercion to booleans, arrays or objects.

Report storage uses optional numeric `rentalId`, `conversationId` and `listingId`;
its API serializer preserves the current string values and empty-string sentinel
for absent references. Review dates and booking `createdAt` remain `YYYY-MM-DD`
in existing responses; other existing timestamps remain ISO strings. New private
timestamps and expiry fields use BSON Dates. Rental calendar dates remain validated
`YYYY-MM-DD` strings so timezone conversion cannot change an agreed rental day.
Money remains a finite, nonnegative JSON number, rounded to cents for totals.

### ID allocation

#198 provides `allocateId(sequence, { session } = {})`, returning a positive safe
integer, through the shared database dependencies. Use atomic counter increments
in `counters`, keyed by `listing`, `booking`, `conversation`, `message`, `review`,
`itemRequest`, `quickBorrowRequest` and `report`. A report formats its number as
`DS-${number}`; its first number is 101. Other empty sequences start at 1.

Every public `id` has a unique index. Initialization/seed code advances counters
to at least the largest stored or incoming seed ID (never decreases them), and
handles concurrent first allocation using the unique counter key and retry.
Reject exhaustion beyond `Number.MAX_SAFE_INTEGER`. Do not use document count or
`max + 1` per request. Deleted IDs are not reused; gaps after failed writes are fine.
Registered user IDs retain the random `account-*` format with a unique index.

## Collections and indexes

`id` is required and unique on every entity that has a public ID. Field lists
below describe persisted data, not permission to return an entire document.
Keep enum values in [shared/options.mjs](../../shared/options.mjs).

| Model / collection | Persisted fields and relationships | Additional indexes |
| --- | --- | --- |
| User / `users` | `id`, `kind` (`registered` or `demo`), `name`, `displayName`, `campusArea`, `emailVerified`, `authVersion`; registered-only fields described below | Partial unique `email` for documents with a String email |
| Listing / `listings` | `id`, `ownerId` → User, `title`, `category`, `description`, `price`, `image`, `rentalTerms`, `status`; private creation/update timestamps | `{ ownerId: 1, status: 1 }`, `{ status: 1, category: 1 }` |
| Booking / `bookings` | `id`, `listingId` → Listing, `ownerId`/`borrowerId` → User, calendar dates, `status`, `totalPrice`, snapshotted `terms`, `createdAt`, `extensionSequence`, embedded extension/pickup/return records; optional private `sourceOfferId` → Message; private `updatedAt` | `{ ownerId: 1, status: 1 }`, `{ borrowerId: 1, status: 1 }`, `{ listingId: 1, status: 1 }` (overlap checks); partial unique numeric `sourceOfferId` |
| BookingLock / `bookingLocks` | Private, internal only: `_id` is the listing ID (Number), `version` counter. Confirming a request, approving an extension and accepting an offer (#211) bump it inside a transaction so date-holding changes for one listing run one at a time (#208) | Built-in unique `_id` |
| Conversation / `conversations` | `id`, nullable `listingId` → Listing (`null` for a direct chat), exactly two distinct `participantIds` → User, private canonical `participantKey`, timestamps | Unique `{ listingId: 1, participantKey: 1 }`; `{ participantIds: 1, updatedAt: -1 }` |
| Message / `messages` | `id`, `conversationId` → Conversation, `senderId` → User, `type`, `sentAt`; optional `reference: { type, id }`; text or offer fields below | `{ conversationId: 1, id: 1 }` |
| ItemRequest / `itemRequests` | `id`, `requesterId` → User, `itemName`, date range, `approximateArea`, nullable `targetPrice`, `details`, `status`, `createdAt`, embedded response references | `{ status: 1, createdAt: -1 }`, `{ requesterId: 1, createdAt: -1 }` |
| QuickBorrowRequest / `quickBorrowRequests` | `id`, `requesterId` → User, `itemName`, `neededBy`, `neededTime`, `borrowDuration`, `approximateArea`, `details`, `status`, `createdAt` | `{ requesterId: 1, createdAt: -1 }`, `{ createdAt: -1 }` |
| Review / `reviews` | `id`, `bookingId` → Booking, `reviewerId`/`reviewedUserId` → User, three ratings, `comment`, `createdAt` | Unique `{ bookingId: 1, reviewerId: 1 }`; `{ reviewedUserId: 1, id: -1 }` |
| SavedItem / `savedItems` | `userId` → User, `listingId` → Listing, `createdAt` | Unique `{ userId: 1, listingId: 1 }` |
| NotificationRead / `notificationReads` | `userId` → User, `notificationId` (derived event key), `readAt` | Unique `{ userId: 1, notificationId: 1 }` |
| Report / `reports` | `id`, `reporterId` → User, optional linked booking/conversation/listing IDs, `reason`, `description`, `imageName`, `status`, `createdAt` | `{ reporterId: 1, createdAt: -1 }` |
| RecoveryState / `recoveryStates` | Private `userId`, active code or proof digest, `kind`, `expiresAt`, attempts, request revision, captured `authVersion`, recent code digests with timestamps | Unique `userId`; TTL `expiresAt` with `expireAfterSeconds: 0` |
| RecoveryLimit / `recoveryLimits` | Private digest of address/IP key, limiter `scope`, bounded attempt timestamps/admission expiry and `expiresAt` | Unique `{ scope: 1, keyDigest: 1 }`; TTL `expiresAt` |
| VerificationLimit / `verificationLimits` | Private signup limiter scope, HMAC address/IP key, bounded attempt timestamps, public admission expiries and separate private delivery leases | Unique `{ scope: 1, keyDigest: 1 }`; TTL `expiresAt` on transient rows; permanent control row has no expiry |
| Counter / `counters` | `_id` is sequence name; `value` is last reserved safe integer | Built-in unique `_id` |

Schema owners may add query indexes after inspecting their queries. A search
index is not required to preserve existing case-insensitive substring matching;
escape user input before using a regex. Do not silently replace substring search
with different text-search semantics.

### User/account privacy and seeded identities

Use one private User document for both registered and demo identities. Hassan
owns its schema and public projections; other features never serialize it raw.
Registered documents require a normalized NYU `email`, compatible scrypt `salt`
and binary `passwordHash`, verification state/digest, and nonnegative integer
`authVersion` (initially 0). Verification/reset metadata is never public.
Do not store plaintext verification codes or passwords. #239 removes the signup
`demoCode` exception. Signup now uses a six-digit emailed code with a private
nested User verification digest, deadline, attempts, request revision and bounded
digest history. It remains separate from the eight-digit recovery code. Neither
flow returns codes through its API or stores them in browser storage.

Demo documents have `kind: demo`, preserve seeded public IDs and names, and omit
email, password and verification secrets entirely. A plain unique email index
would collide for multiple missing emails: use the partial index above and
validate registered emails before writes. Determine demo identity from `kind`,
never from a client flag or an ID prefix. Both kinds have an `authVersion`, so
demo JWTs can load a real persisted identity through the same middleware.

`DEMO_LOGIN_ENABLED=true` permits selecting only `kind: demo` users locally;
production always disables demo-login endpoints. Demo users cannot use password
login, edit profiles or recover passwords. They cannot become registered users
as a side effect of seed/import. Registered-account seeding is a separate opt-in
using a private password supplied at execution, hashed by Hassan's code.
JWT middleware also rejects demo identities in production, including tokens
previously issued in a development process. Registered login still requires
email verification; local demo login is the explicit exception.

Preserve the signed-in profile projection `{ id, email, displayName, campusArea,
emailVerified }`, plus the existing demo `isDemo: true` flag and empty email.
Public names use the chosen `displayName`, then a nonblank legacy `name`, with
`DormShare student` only as a missing-name fallback. Public directory records stay
limited to `{ id, name }`. Emails, credentials, verification/recovery state and
session versions remain private. `completedRentals` and average reputation derive
from persisted bookings/reviews rather than mutable seeded totals.

### Embedded records and cross-feature writes

- Booking embeds `terms: { pricePerDay, rentalTerms, message }`, nullable
  `extensionRequest: { newEndDate, status }` and pickup/return checks containing
  `{ condition, accessoriesComplete, notes, confirmedBy, confirmedAt }`.
  Preserve `extensionSequence` so repeated extension notifications have new IDs.
- Messages live in a separate collection to avoid an indefinitely growing chat
  document. Conversation responses still assemble the existing `messages` array,
  ordered by numeric message ID. Text messages have `text`; offers have
  `totalPrice`, date range, `status` and optional `bookingId`. Do not add a second
  Offer collection or change the existing message API shape.
- `participantKey` is a deterministic JSON encoding of the two sorted user IDs.
  It is private and enables unique conversation creation in either direction;
  a multikey unique index on `participantIds` alone would not express this rule.
- Direct conversations (#253) use `listingId: null` and the same unique compound
  index, yielding one direct chat per pair alongside listing chats. No index drop
  or ID migration is needed. Only listing chats can create rental offers.
- Optional message references (#253) store only `{ type: "listing" | "quick" | "item",
  id: positive Number }`. API serializers resolve current public card details, or
  return `available: false` without titles/images/links for unavailable sources.
  Old messages remain valid; ordinary text replies need no reference. See
  [the #253 contract](253-message-references.md).
- ItemRequest embeds responses `{ responderId, conversationId, messageIds }`.
  The response service checks that referenced messages belong to that conversation
  and responder. Keep the existing requester-versus-responder privacy projection.
- Notifications remain derived from persisted bookings, reviews and messages.
  Persist the per-user read markers, not a second mutable copy of all event text.
  Unread removes the marker; mark-all-read inserts markers for currently visible
  events only. Preserve current notification IDs, including extension sequence.
- Dashboards, reputation and the combined requests board are queries, not new
  collections. Static rules and option lists remain code. Persist image URLs or
  current report filename metadata; this sprint does not invent a file upload.

Use conditional updates for state transitions, matching actor, current status
and relevant revision. Two competing approvals/pickups must not both succeed.
For multi-document work use an Atlas transaction with the same session passed
through shared services: accepting an offer creates one confirmed Booking and
marks that Message accepted; request responses create/link chats and messages
with their response references. The unique `sourceOfferId` is an additional
duplicate-booking guard, not a substitute for a consistent acceptance transaction.
After an already-completed transition return the current API's 409 behavior.
Never send email inside a transaction that may retry.

Avoid hard deletes in this migration; use existing listing/request statuses.
Stored booking terms and reports must remain meaningful after a listing is paused.

## Shared interfaces for #198–#204

These are the interfaces to implement in later tasks; they do not exist yet.

Use `back-end/database/connection.js` for connection lifecycle,
`back-end/database/allocateId.js` for counters, `back-end/models/index.js` for
`createModels`, and `back-end/seed/index.js` for the seed entry point. Feature
owners add their schemas under `back-end/models/` and coordinate registry edits.

| Interface | Contract |
| --- | --- |
| `connectDatabase({ uri })` | #198 opens one Mongoose connection, waits until ready and returns it; no seeding or deletion |
| `createModels(connection)` | Shared registry registers each feature owner's schemas on that connection and returns model handles; repeated registration is safe |
| `createApp({ database, ...existingOptions })` | Inject `{ connection, models, allocateId }` for migrated routes, exposed consistently as `app.locals.database`; tests inject their own connection |
| `allocateId(sequence, { session } = {})` | Shared counter allocator described above; all creation paths, including offers, use it |
| `seedDatabase({ database, fixtures, registeredAccountSeed })` | #199 validates records/references, reserves seed ID ranges and inserts missing records in dependency order |
| `currentUser` and `requireUser` | #202 resolves optional JWT identity, then guards protected routes; both request identity fields use the same public User ID |

#198 loads environment through the existing `config.js` loader, using exported
environment, then `.env.local`, then `.env` precedence. Update `db:check` to use
the same configuration path. Startup connects before accepting traffic and closes
the listener/connection on shutdown. Missing/failed Atlas configuration fails
clearly; it never silently serves mock data as persistent data.

Keep injected fixture-based tests while features migrate, but isolate that adapter
to tests. An explicitly temporary unmigrated route may still use the existing
store until its feature PR lands; document this transition and remove all runtime
mock bootstrap/fallbacks in #219 before the Sprint 3 persistence demo.

Use HS256 JWTs with a private signing secret, issuer `dormshare`, audience
`dormshare-web`, a one-hour expiry, public user ID in `sub`, and integer
`authVersion`. Verify these claims and pin the algorithm. Every protected request
loads the persisted User and compares auth versions; reset increments the version
atomically with the password change. Never trust actor IDs from request data.
Keep `{ user, token }` and the bearer header. #203 stores the token in per-tab
`sessionStorage` for refresh restoration and validates it through `/users/me`
before exposing a signed-in identity. Clear tokens/user caches on invalidation or
logout and preserve the existing stale-response guards. Refresh tokens and
cross-tab persistent login are outside this sprint's contract.

Missing bearer leaves identity unset; protected routes return 401 through
`requireUser`. Invalid/expired bearer returns 401, and database failures return
a safe 503. Public listings, public reputation and community rules remain public.
Account login/signup/verification/recovery keep their public entry points. Guard
all private reads and writes, including saved items, dashboards, notifications,
chats, requests and handoff, in the same change that removes `owner-1` fallback.

#200 keeps `{ error: string, errors?: { [field]: string } }`. Validate request
types, lengths, enums, safe ID ranges, calendar dates, allowed fields and related
records before writes; database casting is not request validation. Use explicit
field allowlists and derive ownership server-side. Preserve current route status
and privacy rules: 400 validation, 401 authentication, 403 forbidden, 404 missing
or intentionally hidden record, 409 duplicate/invalid transition, 429 limiting,
503 database unavailability and safe 500 for unexpected failures. Preserve
`Retry-After` where present. Mongoose validators and unique indexes are a second
layer; map duplicate-key races to an appropriate existing conflict response.

## Recovery persistence

#204 replaces process-local HMAC keys, Symbols and object-identity checks with
stable private digest configuration and stored revisions. Store digests only;
never put a usable code, proof or JWT in public records/logs. Use a request
revision to fence older delivery completions and capture the User's auth version
to reject recovery state after a password change. Check deadlines at use time:
TTL deletion is asynchronous and cannot decide whether a code/proof is valid.
Do not put a verification-code TTL index on User: expiry must clear or invalidate
the code, never delete the student's account.

Keep the existing 15-minute code, five wrong attempts, five-minute single-use
proof, generic confirmations, admission bounds and IP/address limits. Atomic
updates increment attempts and replace code with proof; a transaction consumes
the proof, updates the password and increments `authVersion` together. Recovery
limiter windows must survive restarts even if expired recovery state is deleted;
keep them in separate records. Delivery occurs outside transactions and is
activated only if its revision is still current. Use synthetic email adapters
in automated tests. Implementation details remain Hassan's #204 responsibility.

## Seeding and completion evidence

Each feature owner contributes fixtures using these public IDs. #199 validates
the full input before writing, including cross-record links; it imports nested
fixture conversations into Conversation and Message records. Run explicit demo
seeding with backend traffic stopped. Reserve counters above stored/incoming
IDs before inserts. Use insert-only upserts keyed by public/compound identity;
never overwrite edited data, auth versions, read state or changed passwords.
Reruns do not duplicate records. Startup never seeds or clears anything.

Normal demo seeds use password-free demo users. Optional synthetic registered
seeds require a private password at execution and the account hashing helper;
commit no reusable passwords, hashes or recovery permissions. Recovery fixtures
belong to isolated tests rather than the normal demo seed set.

Feature PRs retain existing response tests and add Atlas-backed checks in a
dedicated test database. Database setup must refuse cleanup of the normal shared
database. #220 verifies create/read/update after a new connection and backend
process, duplicate-email/review/save races, offer acceptance consistency,
cross-user access, token revocation and expiry/attempts across restart.

This documentation PR can establish the reviewable contract for #197. It does
not close #198–#200 or prove Atlas persistence. Those tasks need their own code,
private connection configuration and verification evidence. Revisions to shared
fields/API contracts require review with their owners before implementation.
