# Listing date availability (#302)

Owners open **My Listings → Manage unavailable dates**, enter an unavailable-from
and available-again date, and save. Ranges can be removed; overlapping/adjacent
owner ranges are merged. Availability is independent of draft/published/paused
status. Existing listings default to no owner blocks, without a data migration.

Renters see a monthly calendar on listing details and rental requests. Booked and
owner-blocked days are grey with a strike-through and accessible date/reason labels.
Calendar buttons or the existing date fields select dates. A range spanning any
unavailable day disables submission and shows an explanation. The server rechecks
availability, so a stale browser cannot create a conflicting confirmed booking.
Availability refreshes every 15 seconds while visible, on focus and on tab return.
Initial availability failures require a retry before requesting; later failures
retain the last known dates, with a visible retry action.

## Date and storage rules

All rental ranges are `[startDate, endDate)`: pickup is included, return is excluded.
For a booking from 20 to 22 December, 20/21 are grey; a new pickup on 22 is allowed.
A rental ending on 20 is also allowed. The calendar permits that return boundary
and labels it “Available for return only”. Pending requests, cancelled/declined
rentals and completed rentals do not hold dates. Confirmed, active and
extension-requested rentals hold their existing range; a requested extension only
holds the extra days once approved.

- `Listing.unavailableDates`: up to 100 validated `{ startDate, endDate }` ranges.
- `PUT /api/listings/:id/availability`: authenticated owner only, strict JSON body
  `{ unavailableDates: [...] }`; replaces the owner ranges, never modifies bookings.
  Invalid dates/fields return 400; outsider 403; existing-booking conflict 409.
- `GET /api/listings/:id/availability`: published listings only, `Cache-Control:
  no-store`, `{ ranges: [{ startDate, endDate, reason: "owner" | "booked" }] }`.
  No booking IDs, participant identities, messages or rental terms are returned.
- The existing per-listing `BookingLock` transaction serializes owner changes with
  confirmations, accepted chat offers and extension approvals. Listing reads and
  availability writes use that transaction's session. Booking requests and extension
  proposals check blocks too; proposals are rechecked before they can hold dates.
- Ordinary listing detail/status/photo routes use owner-scoped, validated `$set`
  updates limited to their intended fields and return the current record. They do
  not save an earlier hydrated document: on legacy listings its default empty
  availability array could otherwise erase a newer date block.
- Mongoose validates stored ranges; shared range/date helpers keep server/client
  overlap and exclusive-return rules consistent. Only owner ranges are stored on
  listings; booked ranges are derived from current rentals, so cancellations free
  dates without duplicating calendar state.

## Validation

Local synthetic browser checks covered desktop, 390px and 320px layouts: booked
and owner-blocked dates disabled; return at a blocked boundary permitted; typed
crossing rejected; a valid adjacent request saved; owner add/reload/remove worked;
blocking an existing booking returned the conflict message. No horizontal overflow
at 390/320px and no browser console errors were observed. These use process-memory
fixtures, not production or Atlas.

Normal tests cover HTTP permissions/input/privacy, boundary and containing ranges,
all holding statuses, chat acceptance, extensions, concurrent owner/confirmation
writes, Mongoose defaults/validation, transaction-session propagation and stale legacy
detail/status/photo writes. The legacy race is exercised through real Mongoose
hydration and write generation with only collection I/O replaced by synthetic
results; all four regressions failed before the targeted-update fix. The
opt-in Atlas test also checks a fresh connection, stale legacy writes and the real
transaction race:

```sh
# Uses only randomly named collections in a dedicated dormshare_test database.
npm --prefix back-end run test:atlas -- --grep 'Atlas owner availability'
```

Atlas tests require private `TEST_MONGODB_URI` configuration and an allowed IP.
The suite initializes the `booking` counter at zero inside its own randomly named
Counter collection before starting the app. The allocator only increments existing
sequences; creating an empty collection alone does not initialize a sequence.

### Atlas validation record

Hassan's [operator review](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/304#pullrequestreview-6364315735) records:

- Unmodified `f687c85`, at `2026-12-16T03:20:44.963Z`: persistence and the four
  stale ordinary-write paths passed; the concurrency case stopped before its race
  because the missing counter made the first booking request return 503.
- A temporary copy of `f687c85` with the single isolated
  `Counter.create({ _id: 'booking', value: 0 })` initialization, at
  `2026-12-16T03:21:40.615Z`: all three real Atlas tests passed, including the
  owner-block/confirmation race. This was a diagnostic run by Hassan, not a run
  of the subsequently committed head by Sherry.
- The committed fixture now includes that initialization. A fresh run against
  the committed revision remains required. Sherry's direct Atlas connection failed
  before collection creation; SSH to the Droplet is also blocked in this execution
  environment, so the operator's tunnel was not recreated or left running here.

Hassan reports his isolated test collections were cleaned up and his temporary
SSH tunnel was closed. No production data, credentials or access rules were changed.
