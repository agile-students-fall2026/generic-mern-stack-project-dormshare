# Quality and security audit

This report covers the portfolio quality release in issue #316. All runtime checks below use synthetic local data. Live Atlas, Cloudinary and email checks remain part of the separate hosting release.

## Product changes

Requests is now the single way to ask for an item that is not listed. Quick Borrow duplicated that purpose, so its separate entry and form were removed. Old URLs redirect through authentication to the canonical form. Existing quick request records, filters and message references remain readable. No stored data was migrated or removed. Daily date rules remain unchanged.

New requests open their own detail page after submission. The board separates Community, My requests and Replies. New requests have a close action. Legacy quick records retain their original expiry behavior.

## Controls and workflow coverage

| Flow | Verified behavior |
| --- | --- |
| Marketplace and access | Guest direct navigation, filters, details, protected actions and account return paths remain covered by the portfolio suite. |
| Requests | Validation, failed submission and retry, new detail, replies, close, legacy URLs and message references. |
| Listings | Retained HTTPS image preview/removal, edit/save, preview focus, draft creation, publish/pause and availability blocks. |
| Photo failure recovery | Real fixture PNG becomes WebP; an injected upload failure preserves one saved draft, input and selected file; retry does not duplicate the listing. |
| Borrowing | Future-date request, booking summary, withdrawal, required pickup condition check and extension waiting state. |
| Lending | Booking confirmation with terms acknowledgment, return confirmation and saved condition summary. |
| Reviews | Failed review lookup exposes retry, then review submission and a persisted reputation entry. |
| Chat | Text and decimal offer, conflict feedback, retained input, locked pending controls, cancellation focus and successful retry. |
| Saved items | Save, reload and unsave. |
| Notifications | Read/unread, mark all, empty unread state and reload. |
| Profile | Edit name/area, return to profile and reload. |
| Reports | Specific missing subjects cannot silently become general reports; retry and text-evidence submission keep their context. |
| Keyboard and mobile | Skip link, route focus, fragment targets and query-only focus retention; over 380 focus observations including over 340 native Tab/Shift+Tab steps across six views. |

The report evidence picker collected filenames without storing files. It was removed. The UI now states the supported written-evidence behavior. Device camera capture is outside these fixture checks.

## Security findings and fixes

- Added login/signup admission before expensive lookup, hashing or account creation. Password hashing is asynchronous, with four active jobs.
- Added authenticated mutation budgets: 120 writes per user per minute, 1,000 per user per hour, 600 per IP per minute and 1,200 globally per minute. Admission metadata is bounded to 10,000 keys. Reads and authentication failures retain their normal behavior.
- Limited photos to two active requests before buffering and 24 MP before decoding. Existing 5 MB, ownership, WebP, metadata removal and exact cleanup-path protections remain.
- Added API no-store, content-type, framing and referrer headers, including on errors. Express branding is disabled.
- Reviewed authorization, public/private projections, mass assignment, validation, injection surfaces, uploads, storage URLs, booking transitions, reporting, messaging, recovery and trusted proxies. No further concrete bypass was identified in that review. This is not a proof that every possible vulnerability is absent.

Limits return 429 with Retry-After. Tests cover expiry, clock rollback, metadata saturation, identity/IP rotation, all mutation methods and blocked message/report/listing writes.

## Independent review follow-up

Requirements and code reviewers independently found that creating a request changed the query view without restoring focus or scroll. The fix distinguishes Requests page changes from filter changes and reveals the loaded new-request heading. Regression checks cover all three widths and a 320x203 viewport. Child forms keep their own deliberate initial focus.

## Dependency and secret checks

Backend and frontend npm audits reported zero advisories after the patched dependency update. Five moderate development-tool advisories were resolved with explicit patched glob/minimatch overrides. Production dependencies were unchanged. The full backend coverage command ran against the new resolved tree.

Gitleaks 8.30.1 scanned 523 commits and about 3.44 MB of history with no matches. Output was redacted. The CI script pins the release archive digest and fails if integrity verification fails. CI now gates on the secret history scan and dependency audits at high severity or above.

## Validation

- Backend: 901 tests pass with the patched dependencies; measured statement coverage is 98.05% over the configured coverage set.
- Frontend: 306 tests, lint and production build pass.
- Deployment script regressions: 17 pass.
- Requests browser checks pass at 1280, 390 and 320 px.
- Eight signed-in workflow browser checks pass with local React and in-memory Express fixtures.
- Mobile focus checks pass at 320x500, 390x500 and 320x203.

Reproducible browser commands are in [the browser test guide](../../front-end/test/browser/README.md). Normal automated checks and setup are in the [root README](../../README.md).

## Remaining verification and scaling limits

- Live deployment, provider authorization, real email delivery and restart persistence need the existing Atlas project access and live verification.
- Admission counters are per process and reset on restart. Multiple replicas require shared admission state.
- Existing list contracts remain unpaginated and need pagination before large-scale use.
- Photo resource limits are verified with synthetic fixtures. Production peak-memory profiling has not been performed.
- Device camera and real mobile browser permission behavior require device testing.
- The local Docker daemon was unavailable. GitHub CI still builds and inspects the production image. No container OS vulnerability scan is claimed here.

Independent requirements, code and defensive security reviews are complete. The request focus finding was fixed and independently retested at all three widths, including 320x203. No unresolved review blocker remains. The final frontend suite, eight signed-in browser workflows and mobile focus checks also pass after the fix.
