# Public display names

## Requirement

Show each student's chosen display name across DormShare. Keep emails, credentials,
verification and recovery state, session versions and other private account fields
out of public responses. Deliver this change in a separate pull request.

## Existing behavior

`services/accounts.js` anonymizes registered directory entries. The bootstrap and
reputation routes apply the same masking again. The owner dashboard has a separate
User query and masking rule. Notifications use directory names in production and
raw fixture names in tests. Registration and profile edits already store
`displayName`, so no database migration is needed.

## Interface

`publicDisplayName(user)` in `back-end/services/publicUser.js` accepts an optional
object with optional `displayName` and `name` values. It returns a string. Choose
the first nonblank string from `displayName`, then legacy `name`, trimming outer
whitespace. Use `DormShare student` if neither is usable. Never read email or
credential fields. Account kind and ID prefixes do not change this rule.

`accounts.directory(ids)` keeps its existing asynchronous interface and returns
only `{ id, name }` entries. Persisted queries select only public name fields.
Bootstrap visibility filters, reputation counts, dashboard rental fields and
notification IDs stay the same. Authorized self-profile endpoints still return
the signed-in student's own email through their existing explicit projection.

## Implementation plan

- [x] Add failing regressions for chosen names in directory and public API results.
  Use different display and legacy names. Assert exact public user keys and absence
  of synthetic private account values. Cover blank and missing-name fallbacks.
- [x] Add the shared name resolver. Use it in account directories, bootstrap,
  reputation profiles and reviewer names, dashboard borrower names, notifications
  and demo account labels. Include `displayName` in restricted database projections.
- [x] Update assertions that encoded the old generic-name requirement. Preserve
  signed-out visibility and authorization assertions. Update contracts #197/#201
  and the backend account documentation to state the new public-name policy.
- [x] Verify persisted names and profile edits through isolated Atlas collections.
  Cover bootstrap, public reputation, dashboard names and notification messages.
- [x] Run the backend and frontend suites, lint, build and whitespace checks.
  Review correctness and output privacy before creating a draft PR for teammates.

## Boundaries

Do not seed the application database, change private environment files, send live
email or change the running main checkout. No new dependency or frontend redesign
is needed. A profile edit is visible on the next data request; automatic cache
refresh remains governed by existing page behavior.

## Verification

Seven new regressions failed against the old behavior and passed after the fix.
All 769 backend tests, 242 frontend tests and 26 targeted Atlas tests passed.
Frontend lint, production build and whitespace checks passed. Correctness and
security reviews found no blocking issues. Atlas checks used isolated owned
collections and removed them afterward. No application data or live email was
used for this verification.
