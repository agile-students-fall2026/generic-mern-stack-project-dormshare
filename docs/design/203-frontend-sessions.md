# Frontend JWT sessions

Implements #203 from master d40b5fb, after the reviewed account and JWT
integration in #229. Existing code uses `createAuthSession` for sign-in,
profile updates, pending verification and reset ordering. `api` already carries
the active bearer and rejects inherited responses from older session revisions.
`setCurrentUserId` clears bootstrap arrays and `MockData` remounts their readers.

## Interface and invariants

`createAuthSession({ onCurrentUser, onPendingSignup, onRestoration })` keeps its
current account actions and adds `connect(): () => void` and
`retryRestoration(): Promise<void>`. The restoration callback receives
`{ status: 'restoring' | 'ready' | 'error', error: string | null }`.
The initializer is inert. `AuthProvider` connects in an effect and returns its
cleanup. Cleanup unsubscribes and fences that connection's restoration without
removing storage or signing out. StrictMode can connect again safely.

Store only the validated bearer string in sessionStorage under
`dormshare-session-token`. Storage access is optional and exception tolerant.
Do not store profile, password or recovery permission. On refresh, a stored
string is an untrusted candidate until explicit-token `/users/me` succeeds.
Only then install the default bearer, clear identity caches and publish the
server's user. New login uses the same validation and installation path.

No candidate produces anonymous `ready`. HTTP 401 clears storage and identity
and produces anonymous `ready`. Network, server and response-read failures
retain the candidate, expose no identity and produce retryable `error`.
Logout and reset remove stored candidates even before restoration commits.
Existing sequence guards preserve newer login and verification actions while
rejecting old restoration, login and profile results.

`subscribeSessionInvalidation(listener: () => void): () => void` reports only
actual HTTP 401 responses for a nonempty token that still equals the active
token at the captured API revision. Explicit current-token profile calls count.
Public auth calls, anonymous calls, unrelated candidate tokens and stale
responses do not. Check currency after reading the error body. The controller
clears bearer, token storage, identity and caches without deleting unrelated
pending verification. HTTP 403 is an authorization error, not session expiry.

## Routes and account data

A session boundary waits before shared bootstrap or private pages. It offers
retry and signed-out continuation after a restoration failure. Private routes
redirect only after restoration confirms an anonymous user. Login, signup,
verification and recovery remain reachable. Browse, details, public reputation
and community rules remain public. Keep existing recovery navigation state.

Saved-item state belongs to the current identity revision. Anonymous browsing
uses an empty list and makes no private request. Switching or logout discards
old saved lists, errors and pending IDs. Old loads and save mutations cannot
publish results into another identity. Clear browser-only booking markers when
identity changes, alongside the existing shared data cache invalidation.

Browse, listing details and borrowing activity share one account-scoped
SavedItemsProvider above their route groups. Navigation within an account keeps
the saved list and pending operations mounted. A save or unsave that completes
after navigating must update the destination view. Private route guards remain
before bootstrap. The provider never gates public routes and makes private
reads only for a validated account ID. Account switches still replace its state
through the identity revision. Public account, recovery and community-rules
navigation share this provider so pending changes also survive those detours.

No refresh tokens, cross-tab sessions, server changes, new dependencies or
persisted recovery state are included. #204 owns persisted recovery.

## Implementation plan

1. Add failing API tests for current-token 401 notification, explicit-token
   profile calls, public/anonymous exclusions, stale response bodies and cleanup.
   Add the subscription and preserve existing ApiError behavior.
2. Add failing session tests for validated token storage, restore success/401,
   transient retry, unavailable storage, StrictMode reconnect, logout/login/reset
   races and unrelated pending verification. Extend the controller and provider.
3. Add browser regressions for private refresh, anonymous browsing without saved
   requests, expired/revoked sessions, saved-item isolation, delayed restoration,
   retry, direct setup/profile navigation and public recovery during failure.
   Wire route boundaries, saved-item guards and accurate profile copy.
4. Run frontend tests, lint, build and backend tests. Run browser checks in
   Chromium and WebKit. Check Atlas persistence/authorization with isolated
   test collections. Obtain independent correctness and security review.
5. Commit focused changes, publish a separate PR to master and request peer
   review. Keep #203 open until review and merge. Do not merge the PR.

## Verification on December 2, 2026

- All 245 frontend tests pass, including 24 additional API, restoration and
  identity regressions. Existing signup and overlapping recovery cases pass.
- All 584 backend tests and all 18 isolated Atlas checks pass. No backend source
  changes were needed for this task.
- Frontend lint, production build and whitespace checks pass.
- All 12 browser scenarios pass in both Chromium and WebKit. They cover direct
  private refresh, StrictMode reconnect, anonymous access before bootstrap,
  transient retry, signed-out continuation, expiry, version revocation,
  malformed tokens, registered setup, recovery navigation and delayed saved-item
  reads and writes after switching accounts.
- Review identified two gaps, each reproduced before correction. Reset now
  cancels restoration retries separately from newer sign-ins. Private guards
  run before bootstrap so an outage cannot prevent anonymous sign-in redirects.
  Both reset completion orders have regressions. The existing newer sign-in
  waiting for its profile remains protected.
- Follow-up correctness and security review have no outstanding findings.
- Atlas checks touched only owned random test collections. Browser checks used
  synthetic accounts and local fixture APIs. No application records were
  changed and no live emails were sent.
- Peer review and merge remain required for completion of #203. #204 remains
  separate.

## Saved-item navigation review fix

Omer's review identified saved-item state lost when the provider unmounts during
navigation. Direct browse-to-activity navigation preserved state in the tested
route layout. Visiting Profile before borrowing activity reproduced the stale
view for both delayed saves and delayed unsaves. Community Rules reproduced the
same gap when it remained outside the provider.

App now uses one SavedItemsProvider across all routes. The provider resets its
account data on identity revision changes without remounting its child pages.
That preserves sign-in callbacks and public recovery navigation. It never waits
for saved-item loading before rendering those pages. Restoration and required
identity checks still run before private bootstrap, and anonymous sessions do
not request saved items.

Both navigation regressions failed before correction and now pass. All 14
browser scenarios pass in Chromium and WebKit. Existing late-load and late-save
account-switch checks still pass. All 245 frontend tests, lint, build and
whitespace checks pass. Backend source is unchanged; the earlier 584 backend
tests and 18 Atlas checks remain the recorded backend validation.

Independent correctness and security re-review found no outstanding issue in
this navigation fix. Omer's peer re-review remains pending.
