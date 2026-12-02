# JWT authorization

Implements #202 on top of the reviewed account migration in PR #227.
PR #227 remains independent and must be reviewed before this change merges.

## Contract and existing code

The shared contract in `197-database-contract.md` specifies HS256, issuer
`dormshare`, audience `dormshare-web`, a one-hour lifetime, string `sub` and
integer `authVersion`. Account routes currently issue opaque map-backed sessions.
`middleware/currentUser.js` resolves those sessions and supplies owner-1 when
no bearer is present. Existing feature routers already compare their records
against `currentUserId`, but lack a shared authentication guard.

Use the maintained jose package for signing and verification. Do not implement
JWT encoding or cryptographic verification manually. The token service exposes:

- `createTokenService({ secret: string, now?: () => number }): TokenService`
- `TokenService.issue(user: { id: string, authVersion: number }): Promise<string>`
- `TokenService.verify(token: string): Promise<{ sub: string, authVersion: number }>`

Require a nonblank signing secret with at least 32 UTF-8 bytes. Load it from
ignored backend settings as JWT_SECRET. Production has no generated default.
Pin HS256 and require issuer, audience, subject, issue time, expiry and version.
Reject malformed identities, unsafe versions, bad signatures, wrong algorithms,
wrong issuer/audience, future issue times and expired or overlong lifetimes.
Return safe 401 errors without disclosing tokens or verification diagnostics.

## Middleware and route ownership

`currentUser(request, response, next)` resolves an optional bearer using the
injected token service, then reads the current account. It compares authVersion,
requires verified registered accounts and rejects demo users in production.
On success it sets both identity fields to the same public ID and supplies the
private account snapshot to profile handlers. Missing bearer leaves both fields
unset. Invalid supplied bearer returns 401. Database failures remain safe 503s.

`requireUser(request, response, next)` returns 401 when no verified identity is
available. Apply it before any private router loader or parameter lookup.
Existing record ownership checks remain in place after authentication.

Public reads remain health, published listings, public reputation and community
rules. Signup, verification, password login and recovery remain public entry
points. Demo entry points retain local gating. Guard all booking, handoff, chat,
request, board, owner dashboard, renter dashboard, saved-item, notification and
report routes. Guard profile and private review routes individually.

Listing management shares a mount with public listing reads. Use per-route
guards and move owner parameter loading after the guard. Do not mount an
unconditional guard on broad /api routers that would intercept later public
routes. Cover Express case/trailing-slash handling through actual route tests.

The temporary mock bootstrap stays accessible for public browsing. Allowlist
its response keys. Anonymous responses contain public user projections and
published listings with empty private arrays. Authenticated responses include
only the viewer's rentals/chats, their referenced listings and reviews, and
permission-filtered request responses. Reports and other private dynamic keys
must never enter this bootstrap. Preserve its validated frontend shape.
The frontend bootstrap cache must be scoped to identity in this same task.
Clear it on switching or logout, reject superseded loads and hide private views
until the current identity's bootstrap is ready. Include only request responses
whose conversation and message references are visible in the returned graph.

## Account and recovery changes

Login and local demo login return signed JWTs in the existing `{ user, token }`
shape. Remove the opaque session map. Reset revocation uses the existing
conditional authVersion increment in User. Every protected request reads that
version, so a token issued during an overlapping reset cannot stay usable.
The fixture adapter also increments its user's authVersion on password change.
Persisting reset codes/proofs and limits remains #204.

## Tests and execution

1. Add failing token tests for signature, exact expiry, algorithm, issuer,
   audience, missing claims, invalid versions and secret configuration. Implement
   the small token service with an injectable clock.
2. Add an anonymous route matrix. Prove every private path returns 401 before
   feature data access. Verify public reads, mixed listing paths, safe bootstrap,
   wrong-account actions, production demo rejection and missing/stale users.
3. Wire account issuance, middleware and startup configuration. Preserve public
   recovery mounting and its stale-response/overlapping-request tests.
4. Migrate feature tests to explicit signed fixture identities. Test-only app
   helpers supply synthetic secrets. Production has no test authentication path
   or default user. Replace session-map assertions with JWT behavior assertions.
5. Add isolated Atlas JWT checks for persisted identity/ownership, expiry,
   password-reset revocation and token use after a fresh backend process with
   the same secret. Use random owned collections and synthetic mail only.
6. Run backend, frontend and Atlas suites. Review correctness and security.
   Commit focused changes and publish a separate stacked PR requesting review.
   Do not merge either PR or close #202 before required verification and review.

Frontend session storage and refresh restoration remain #203. Existing API
helpers already carry bearer strings. Bootstrap identity invalidation is included
here because the new server projection must not share cached private records
between identities.

## Library references

- [Signing](https://github.com/panva/jose/blob/main/docs/jwt/sign/classes/SignJWT.md)
- [Verification options](https://github.com/panva/jose/blob/main/docs/jwt/verify/interfaces/JWTVerifyOptions.md)

## Verification on December 1, 2026

- 584 backend tests pass. Measured coverage is 98.91% statements and 96.21%
  branches. JWT middleware has full measured coverage.
- 221 frontend tests pass. Frontend lint and production build pass.
- All 18 Atlas checks pass, including four new JWT cases for persisted ownership,
  exact expiry, wrong keys, reset revocation across independent apps and token
  use in a fresh backend process. Only owned random test collections were changed.
- Chromium checks pass for anonymous browsing, demo JWT login, logout cache
  clearing, second-account bootstrap isolation and registered password sign-in.
- Correctness, requirements and security reviews have no outstanding findings.
- Signing configuration is kept in ignored backend settings. Tests use synthetic
  keys and email adapters. No application records were changed or emails sent.
- PR #227 remains the parent dependency. Neither task is merged by this work.

## Parent report fix

Includes #227's fix for reports lost by the temporary user-directory overlay.
The cached store now owns its report array before any per-request overlay is
created. Regression tests verify read-after-create and consecutive report IDs.
The JWT bootstrap still excludes reports through its explicit response fields.
The complete 584-test backend suite and 221 frontend tests pass with this fix.
