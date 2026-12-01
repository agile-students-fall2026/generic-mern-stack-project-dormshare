# Shared request validation and error handling (#200)

This implements the conventions in [#197's contract](197-database-contract.md).
It is built on #198 and follows any changes agreed during that PR's review.
Feature owners adopt these helpers as they replace their mock routes with models.
Only saved-item POST/DELETE are migrated to the shared middleware here; feature
persistence and JWT authorization remain in their assigned Sprint 3 issues.

## Validate, authorize, then write

1. Apply the shared JWT guard to protected routes when #202 provides it. Resolve
   identity from the server; never accept `ownerId`/`userId` as authority.
2. Validate explicit body, parameter and query fields before any model operation.
3. Read only `request.validated.body`, `.params` and `.query`. Use explicit model
   filters and update fields, with server-derived ownership and IDs. Never spread
   `request.body` or `request.query` into MongoDB filters or update operators.
4. Check related records, permissions and allowed state transitions before writes.
   Preserve intentional 404 privacy behavior for records hidden from the caller.
5. Keep Mongoose schema validators and unique indexes as a second layer. Updates
   that use `updateOne`/`findOneAndUpdate` need `runValidators: true`. Validate
   cross-field rules in the feature service as well. Use the shared transaction
   session where #197 requires atomic multi-document changes.

The shared validation is the course-required `express-validator` integration.
It does not automatically validate endpoints that have not adopted it.

## Route integration

```js
import { body } from "express-validator";
import { bodyId, calendarDate, paramId, validateRequest } from "../middleware/validateRequest.js";
import { HttpError, requireRecord } from "../errors.js";

router.post("/:id/example", requireUser, validateRequest([
  paramId("id"),
  bodyId("listingId"),
  calendarDate("endDate"),
  body("note").optional().isString().withMessage("Must be text.").bail()
    .trim().isLength({ max: 500 }).withMessage("Use at most 500 characters."),
], { exactBody: true }), async (request, response) => {
  const { id } = request.validated.params;
  const { listingId, endDate, note } = request.validated.body;
  // Feature-specific implementation follows shape validation:
  const booking = requireRecord(await models.Booking.findOne({ id }), "Booking not found.");
  // Authorize the caller against booking before writing or revealing details.
  // Check listingId exists, date order and the allowed booking transition.
  // Use only the fields above, not the original request body, in the write.
});
```

This is an integration sketch: `requireUser`, `models` and business checks are
provided by the feature owner. Do not copy the comments as an implemented write.

`bodyId(field)` accepts only positive safe integer JSON numbers; `"2"`, objects,
arrays, booleans and unsafe values fail. `paramId(field = "id")` accepts canonical
positive decimal URL strings, checks the safe-integer bound, then converts them
to Numbers. Do not use it for String user, report or notification IDs.
`calendarDate(field)` requires an actual `YYYY-MM-DD` date, including leap-year
checks. The feature owner still validates ordering, availability and past dates.

For other fields use explicit `body()`, `param()` or `query()` chains. Validate
types before sanitizers, as several standard validators coerce inputs to strings.
Use `isString().bail()` before trimming, a custom `typeof value === "boolean"`
check for JSON booleans, finite-number checks before numeric comparisons, and
shared option enums. Set meaningful maximum lengths and numeric bounds. Avoid
trimming/changing passwords. Use static `.withMessage()` text. Perform related
record reads in the feature service after shape validation: express-validator
captures errors thrown inside custom validators, so putting model operations
there can disguise an operational database failure as invalid input.

`validateRequest(chains, { message, exactBody })` returns route middleware:

- Invalid requests get 400 with a summary `error` and first message per field in
  `errors`. Submitted values, validation objects and raw exceptions are omitted.
- New writes should use `exactBody: true`: JSON must be an object and unexpected
  fields are rejected with a generic `_body` error. Avoid whole-body `body()`
  validators with this option because they mark all body fields as known.
- The default `exactBody: false` supports existing endpoints that deliberately
  ignore extras. Only declared, validated values appear in `request.validated`.
  Saved-item routes retain this legacy behavior (including ignoring `userId`).
- Location-specific extraction prevents a query-string field substituting for a
  required JSON body field. Always pass field-level chains with explicit locations.

All validator messages must be public, developer-written constants. Do not embed
passwords, tokens, submitted values, query text or database exceptions in them.

## Error contract

Responses keep `{ error: string, errors?: { [field]: string } }`, compatible with
`front-end/src/services/api.js`. For deliberate public failures use
`new HttpError(status, message, { errors, retryAfter })`. `retryAfter` is an optional
positive integer number of seconds; existing response headers are preserved.
`requireRecord(record, message)` returns the record or throws a public 404.
Use `requireRecord` after a privacy-scoped query when the record must stay hidden.

| Failure | HTTP | Shared behavior |
| --- | --- | --- |
| Invalid field or public ID | 400 | Summary plus field messages; no write |
| Missing/invalid authentication | 401 | Feature's public `HttpError` message |
| Forbidden operation | 403 | Feature's public message; preserve privacy rules |
| Missing/hidden record | 404 | `requireRecord` or feature's public message |
| Duplicate index key (`11000`) | 409 | `A conflicting record already exists.` |
| Invalid business transition | 409 | Feature's public message |
| Optimistic document version conflict | 409 | `Record changed. Reload and try again.` |
| Rate limit | 429 | Feature's public message and optional `Retry-After` |
| Schema validation or cast failure | 400 | `Invalid request data.`; raw values/messages omitted |
| Missing Mongoose document | 404 | `Record not found.`; lookup query omitted |
| Database connection failure/timeout | 503 | `Database is temporarily unavailable.` |
| Unexpected failure | 500 | `An unexpected error occurred.` |

The existing JSON parsing/size/encoding and mock-provider error responses remain
compatible. Plain errors with arbitrary `status`/`message` properties are not
trusted as public errors. Only `HttpError` messages are deliberately exposed.

Where an endpoint already has a specific conflict response, catch code `11000`
at that operation and throw `HttpError(409, existingPublicMessage)`. Keep login,
recovery and other privacy-sensitive responses indistinguishable where required;
never expose duplicate `keyValue`, an index name or the driver's full message.
Other failures must propagate to the shared handler. A duplicate response must
not replace a transaction/idempotency rule or cause a non-idempotent write retry.

## Verification

`npm --prefix back-end test` includes HTTP validation before writes, ID/date/type
bounds, allowlist extraction, saved-item integration and real Mongoose error
objects with private values to verify safe responses. Existing frontend API tests
verify field-error compatibility. Coverage now includes shared middleware/errors.

`npm --prefix back-end run test:atlas` adds three #200 checks against isolated
`test200_` collections in `TEST_MONGODB_URI`: no writes on invalid requests,
an actual concurrent unique-index conflict, and invalid-ID versus missing-record
responses. It removes only the collection it creates and never drops a database.
Normal tests do not contact Atlas. Feature owners still test their own JWT guards,
ownership, transactions and persistence against Atlas; these foundation tests do
not assert that unimplemented feature migrations are complete.
