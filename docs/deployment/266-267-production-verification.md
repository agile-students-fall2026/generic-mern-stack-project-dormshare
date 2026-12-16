# Production database and authentication verification

Related issues: #266 and #267.

## Atlas configuration (#266)

1. Confirm the intended application database with Hassan and
   Sherry. Do not use dormshare_test or dormshare_test_*.
2. In Atlas Database & Network Access, allow the Droplet's
   outbound public IP as a single-IP access-list entry.
   Avoid unrestricted 0.0.0.0/0 access.
3. Use a dedicated application database user with readWrite
   access limited to the intended database.
4. Configure MONGODB_URI in the private production runtime
   environment, including the explicit application database name.
   Never put the URI in Git, frontend configuration or image layers.
5. Coordinate runtime configuration with Hassan (#265) and
   service startup with Samuel (#262).

The [live Atlas evidence record](266-production-atlas-evidence.md) documents the
observed production database/user and Droplet entry, existing connection-check
evidence, the owner's early manual global-entry removal, and the successful fresh
administrator connection check after removal.

## Connection verification

From the deployed backend environment, with the same runtime
settings used by the service, run:

    npm --prefix back-end run db:check

Expected output:

    Successfully connected to MongoDB Atlas.

The command must exit with status 0. The command checks connectivity
using ping and does not seed, reset or modify application records.

For the deployed Compose container, an administrator executes:

    sudo docker exec dormshare npm --prefix back-end run db:check

The restricted deployment account cannot run `docker exec`; do not broaden its
permissions. An administrator may use `sudo -n` only with existing non-interactive
authorization or a cached sudo session. This uses the container's injected runtime
environment. It does not load the
operator's local development `.env` or require printing production settings.

Verify that the deployed HTTPS /api/health endpoint returns HTTP 200
with {"status":"ok"} after normal backend startup.

A successful ping alone does not prove write permissions or confirm
that the selected database is the intended one. Confirm database
selection privately and use normal service startup and #268 for
persistence evidence.

Do not run test:atlas or db:seed against production.

## Authentication verification (#267)

[Live #267 evidence](267-live-auth-evidence.md) records Hassan's existing automated
smoke-check result and Sherry's independent public API and two-account browser
checks on the deployed app, with their respective releases and source limits.

Use a registered, email-verified test account and the deployed HTTPS
origin. Supply the following variables through the private
process environment:

- `SMOKE_BASE_URL`: deployed HTTPS origin.
- `SMOKE_EMAIL`: registered, verified test account email.
- `SMOKE_PASSWORD`: test account password.

The script does not automatically load an .env file. Do not commit
or print credentials or session tokens.

Run:

    node scripts/smoke-auth.mjs

The script checks public health, anonymous access rejection,
registered sign-in, authenticated profile retrieval, protected API
access and production demo-login restrictions.

Complete these additional browser checks manually:

- Open /owner-dashboard while signed out; expect sign-in redirection.
- Sign in with the verified test account.
- Open /owner-dashboard and /profile.
- Reload the protected page; expect the session to remain valid.
- Sign out and revisit a protected URL; expect sign-in redirection.
- Using two authorized test accounts, verify that one cannot access
  the other's private booking or report.

## Verification evidence

- Deployed commit/image: pending.
- Atlas database/user and Droplet entry: observed. The owner removed the global entry early; the reloaded list and public checks passed. The fresh post-removal administrator connection check also passed; see the linked #266 evidence record.
- Database connection check: fresh post-removal administrator check passed at 2026-12-16T01:59:47Z, exit 0. The earlier #265 result and the new operator source remain separate in the #266 evidence record.
- HTTPS health check: pending.
- Automated authentication smoke check: all 11 checks passed in Hassan's #265 verification window; see the linked #267 evidence for attribution and release details.
- Browser session and authorization checks: passed, including reload/logout and a controlled report denied to a distinct verified second account; see the linked #267 evidence.

Record only non-secret results. Do not publish credentials, tokens,
account details or private connection strings.
