# Final portfolio readiness implementation plan

> For agentic workers: use the subagent-driven-development skill and independent task and final reviews. Continue through the approved PR, merge and free deployment workflow.

Goal: Complete a final live and repository audit, add actual listing deletion and resolve worthwhile findings.

Architecture: Permanently remove the Listing record through an authenticated owner endpoint. Preserve historical bookings, reviews and conversations. Serialize deletion with booking creation and offer acceptance using the existing per-listing transaction lock. Use existing React management and native dialog patterns.

Tech stack: Express, Mongoose, Atlas transactions, React, Vite, Playwright, GitHub Actions and the existing free Render service.

## Global constraints

- Use natural, simple English. Do not use em dashes.
- Do not request human PR reviewers or tag former collaborators.
- Keep authorization checks on the server. Preserve account verification, ownership checks and existing user data.
- Never seed or reset production. Use isolated synthetic fixtures for mutations and screenshots. Live writes may use only new controlled records owned by the operator.
- No paid services or dependency additions.
- Keep desktop and mobile usable, including keyboard focus, short viewports, loading, errors and empty states.
- Deleting a listing means removing its Listing document, not adding a hidden status or replacing Pause.

### Task 1: Permanent listing deletion

Files: backend ownerListings routes, booking store/routes, conversations acceptance, Booking schema, mock-data bootstrap and shared validator, owner/renter historical title fallbacks; frontend listings API/cache and MyListings confirmation UI; focused backend, database-path and browser tests. Add a focused helper/component if it keeps responsibilities clear.

Interfaces: authenticated DELETE /api/listings/:id returns 204 on success, 401 for anonymous, 403 for a different owner, 404 for missing/invalid IDs and 409 for unresolved rental obligations. It must work for draft, paused and published listings.

- [ ] Cover actual record removal, ownership, all listing states, cleanup, historical reads and overlapping operations with meaningful failing tests.
- [ ] Reject deletion while any booking is requested, confirmed, active or extension_requested. Give a clear resolve-rentals error. Terminal completed, declined and cancelled bookings do not block deletion.
- [ ] Under the existing holdingDates listing lock, re-read listing and bookings, preserve a small historical title marker on terminal bookings, remove saved-item references where practical, then delete the Listing with a conditional owner match. Retain every booking, review and conversation. Do not expose deleted listing descriptions or photos via synthesized catalog rows.
- [ ] A trusted optional Booking listingTitle/listingDeleted marker may support history. Bootstrap must retain properly marked terminal deleted-listing bookings and their reviews without weakening validation of unrelated orphan or active bookings. Owner/renter summaries and booking details show the retained title and an explicit deleted-listing state. Existing older records still work without new fields.
- [ ] Serialize regular booking creation with the same listing lock and recheck the listing inside it. Recheck listing publication inside chat-offer acceptance. A stale request or offer must not recreate an obligation after deletion wins. Use the same MongoDB session for all transactional reads/writes. Fixture paths need equivalent behavior and no ID reuse after deletion.
- [ ] Clean up only the committed deleted listing's managed photo after successful DB deletion. Shared reference assets and placeholders must remain. A provider cleanup failure must not report a failed deletion after the record is gone. Concurrent uploads must clean up uncommitted new photos and must not resurrect a deleted listing.
- [ ] Add per-row Delete actions in My Listings with a native accessible confirmation dialog naming the item. Explain permanence and retained rental/chat history. Cancel gets initial focus, Escape and focus return work, duplicate submissions are blocked, pending/error states are clear, 409 explains how to resolve rentals, success announces removal and gives useful focus even when the last row disappears.
- [ ] Deletion cancels editing/preview only for that item. Unrelated unsaved forms stay intact. Cancel and API failures preserve the listing and all unsaved work. Evict the listing from client caches only after successful deletion. Existing history and chat navigation remain usable without dead controls for removed items.
- [ ] Test real API outcomes, database-path transaction/session use, request/delete and offer/delete races, historical bootstrap validation and no ID reuse. Test browser cancel, keyboard, successful deletion, blocked/failed deletion and unsaved work at desktop and mobile widths. Wire the focused browser test into Chromium and Firefox CI.
- [ ] Run affected backend and frontend tests, lint, build and focused browser checks. Commit only task files. Report test commands, results and limitations to /private/tmp/dormshare-delete-report.md.

### Task 2: Audit findings and repository finish

- [ ] Correct report receipt wording and document the actual portfolio report handling limit. Do not invent a moderation service.
- [ ] Correct the legacy desktop-marketplace browser test to compare query parameters semantically and make its command reproducible. Preserve its actual navigation assertion.
- [ ] Check repository PR/CI protection. Configure suitable existing GitHub protection if permitted, with CI required and no human review requirement. Do not create credentials or grant new access.
- [ ] Resolve any further concrete independent findings. Avoid unrelated redesigns and speculative refactors.
- [ ] Update README and API/user documentation for deletion, real audit evidence and relevant screenshots. Keep class group attribution and the obvious live link.
- [ ] Run final suites and independent requirements and quality reviews. Fix findings, create PR and attach it, wait for CI, merge and verify the exact Render release.
- [ ] Repeat live public checks, guest gates and representative signed-in navigation. Exercise deletion only on a newly created operator-owned disposable listing through the API, retain private verification records and do not delete existing listings.


## Implementation and review record

The deletion implementation is in `4171c32`. The audit fixes are in `cb0ee02`. Independent review led to stale cache protections in `5780ad8` and `ea79068`, and local photo compatibility in `1a611ca`. Automatic editor course reporting was retired in `6f62a7a`.

Local verification used Node 22. Backend tests and coverage passed with 945 tests. Frontend tests passed with 345 tests. Chromium deletion checks passed at 1280px and 320px. Photo and report checks, synthetic screenshots, 162 desktop measurements and 24 deployment tests passed. Both npm audits reported zero advisories. Linux Firefox, Docker and controlled live deletion remain release checks.

See `docs/testing/final-portfolio-readiness.md` for evidence and limits. The PR release record will report actual production results. Existing public listing records will remain unchanged. Fixed image aliases allow the licensed replacements to work without a database image migration.

Final whole-branch review led to `1387e71`, which blocks unavailable chat rental actions while preserving history and replies. The source request, published rental and draft workflows still pass their focused checks.
