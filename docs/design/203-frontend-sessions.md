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
