# Final independent usability audit

This audit follows [the agreed scope](../design/final-usability-audit.md). Three
independent auditors inspected guest, rental and management journeys. They used
the real React application, Express fixture APIs and synthetic records. No live
provider or production data was used.

## Confirmed findings and changes

| Journey | Finding | Result |
| --- | --- | --- |
| Guest item selection | Dates and filtered browse context disappeared after sign-in or owner reviews. | Validated public date and filter context stays in the item URL. Reputation offers Back to item. |
| Date selection | Known blocked guest dates continued into authentication, and typed dates did not move the calendar. | Usable date ranges are checked before authentication. Calendar months follow edited dates while manual navigation remains available. |
| Counter offers | Accepting a counter could create a second booking while leaving the original request actionable. | Explicit sourceRequestId confirms the existing request in the listing transaction. Original terms, message and creation date remain. |
| Continued negotiations | Declining and reopening could drop the source link on the next counter. | Pending source context survives the declined-offer chain. Resolved negotiations can still start independent rentals. |
| Lending | Overdue rentals displayed as active and lacked a useful filter. | The server returns a derived display status used consistently by the filter and badge. |
| Return handoff | A pending extension blocked a real return. | The owner can complete return once, close the extension and preserve agreed price and pickup history. Late answers are rejected. |
| Chat composition | Navigation discarded unsent text. | A bounded, account-scoped memory store keeps text through app navigation. Send completion clears only the captured write generation, preserving newer typing. |
| Listing editing | Add or another Edit action replaced changed fields and photos without a decision. | A native discard dialog preserves exact work on Keep editing or Escape. Reopening the same new draft focuses it. Published saves clearly update the live item. |
| Navigation labels | Unread text overrode the visible Messages label. | Visible link text supplies the accessible name, with unread details included without hiding that label. |

## Independent follow-up

Requirements review found the declined-counter chain and verified its fix with
real UI requests. Defensive review found source terms being replaced from a
mutable listing, an overdue time-zone mismatch, and a same-text draft rewrite
race. Each was fixed and covered by a regression. Counter acceptance preserves
the saved source terms. Overdue filtering and display share the server-derived
status. Draft completion checks both the account revision and write generation.
The same UTC status day is used by Lending, Borrowing and booking summaries,
including midnight checks in Vancouver and Tokyo. Date-entry helpers stay local.

Final stress testing also checks that the visible date draft and URL agree before
immediate reload, so navigation cannot restore the previous selection.

Firefox CI found a crowded footer could reveal only part of the focused report
link. Focus handling now reveals the complete control and its outline within the
footer. The existing long-name, attached-reference and failed-send regression
checks the full input, Send and report control bounds after focus settles.

## Coverage

- The final local backend coverage run passed 920 tests with 98.07% statement coverage over its configured set. The frontend suite passed 325 tests, lint and production build.
- Full backend tests and configured coverage are required before merge. Focused tests cover source authorization, stale requests, unrelated sources, changed dates, competing counters, accept/decline races, extension cycles, return fencing and seed/schema compatibility.
- Frontend unit tests cover safe navigation helpers and draft isolation, completion, bounds and write generations.
- Guest fixtures run at 1280, 390 and 320px through signup, verification, setup, Save, Message, review visits, reload, blocked dates and calendar edits.
- Listing fixtures run at 1280 and 320px with changed text, multiline whitespace, selected/replaced/removed photos, dialog keyboard behavior and live saves.
- Chat fixtures run at 1280 and 320px through conversation switches, app navigation, discard, delayed sends, newer same/different text, account changes, reload and source-load retry.
- Eight lifecycle browser cases cover request/counter acceptance, declined-counter continuation, independent offers, pending-extension return, overdue filtering and Vancouver/Tokyo midnight boundaries.
- The 162-measurement desktop suite, existing eight-workflow quality suite and unread navigation fixtures remain regression coverage.
- An isolated axe-core 4.14.1 scan checked 36 desktop/mobile route states. After correcting navigation labels it reported no violations in those tested states.

CI runs the desktop, polish and usability browser suites in Chromium and Firefox,
alongside backend tests, frontend lint/tests/build, Docker build, deployment
checks and the pinned secret scan. Every check must pass before merge.

## Reproduce

Install both applications with `npm ci`. From the repository root:

```sh
npm --prefix back-end run test:coverage
npm --prefix front-end test
npm --prefix front-end run lint
npm --prefix front-end run build
npx --prefix front-end playwright install chromium
npm --prefix front-end run test:usability
npm --prefix front-end run test:desktop
npm --prefix front-end run test:polish
```

For Firefox, install that engine and set `DESKTOP_BROWSER=firefox`. The
[browser guide](../../front-end/test/browser/README.md) documents other fixture
checks and optional executable overrides.

## Limits

Chat text is held only in page memory for up to 50 recently edited conversations.
Reload, sign-out or an account change clears it. Files and private chat references
are not persisted by that text store. This is protection during app navigation,
not an offline draft service.

Database transaction behavior is tested through fixtures and fake database paths.
Live Atlas, real email, Cloudinary persistence and deployment checks still belong
to the hosting release. Automated accessibility results do not establish full
screen-reader, voice-control, physical-device or true browser-zoom support.
