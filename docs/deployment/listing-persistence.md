# Listing persistence verification (#268)

This read-only check compares explicitly selected **published test listings**
through the existing public API before and after an operator-coordinated restart
or redeployment. It needs Node with built-in fetch and no extra packages, Atlas
URI, account password, JWT, SSH key or production environment file.

Run from a trusted operator's checkout/laptop, outside the application container.
The checker never restarts services, deploys, creates records, seeds or resets data.
Samuel owns restart/rollout operations in #262/#272. Omer owns Atlas setup in #266.

Use `node scripts/check-listing-persistence.mjs --help` for the command shape.
The checker can be reviewed and merged before deployment; keep #268 open until
the live restart and redeployment comparisons have been recorded.

## Before capturing

1. Obtain the actual HTTPS root URL and deployed commit SHA from the service owner.
   Do not assume the operator's local Git HEAD is the deployed commit.
2. Select one or more published listings intended for this test (maximum 20).
   Prefer a test-account listing with distinctive non-sensitive values, created or
   edited through the normal application before capture. Do not modify it between
   capture and comparison. Do not seed merely to run this check.
3. Confirm the selected records and live `/api/health` are available. Agree on the
   restart/deployment window with Samuel and on the intended database with Omer.
4. Run the checker against the same HTTPS origin and listing IDs both times. HTTP
   is accepted only for localhost/loopback fixture or local-development checks.
   URLs with credentials, queries, fragments or path prefixes are rejected.

## Capture and compare

From the repository root, replace the example settings with actual non-secret
values. Supply IDs explicitly; the checker does not enumerate the marketplace.

```sh
SITE_URL='https://YOUR_SUBDOMAIN.duckdns.org'
LISTING_IDS='1,2'
BEFORE_COMMIT='REPLACE_WITH_DEPLOYED_COMMIT_SHA'
SNAPSHOT_DIR="$(mktemp -d)"
SNAPSHOT_FILE="$SNAPSHOT_DIR/listings.json"

node scripts/check-listing-persistence.mjs capture \
  --url "$SITE_URL" --ids "$LISTING_IDS" \
  --snapshot "$SNAPSHOT_FILE" --release "$BEFORE_COMMIT"
```

A successful capture prints `CAPTURED`, not a persistence PASS. It creates a new
0600 snapshot and refuses to overwrite any existing file. Snapshot paths inside
any Git working tree are rejected, including through parent-directory symlinks.
The file contains origin, IDs, commit, timestamp and SHA-256 hashes of selected
listing fields. It contains no raw titles, descriptions, account IDs or tokens.
Keep it private and outside version control; do not attach it to an issue or PR.

Samuel now performs the agreed operation using his production-service/deployment
runbook. Do not create a second server-control script or run automatic seeding.
Once the application is healthy, obtain the **actual resulting deployed commit**:

```sh
AFTER_COMMIT='REPLACE_WITH_RESULTING_DEPLOYED_COMMIT_SHA'
node scripts/check-listing-persistence.mjs compare \
  --url "$SITE_URL" --ids "$LISTING_IDS" \
  --snapshot "$SNAPSHOT_FILE" --release "$AFTER_COMMIT"
```

A successful comparison prints `PASS`, record count, both commit labels and
capture/comparison timestamps. A failure exits nonzero and reports a fixed error
or changed field names without exposing response bodies, URLs, record values or
raw driver/network diagnostics. Comparisons never modify the baseline.

Keep the shell variables and private snapshot for the full verification window.
For restart and redeployment, run comparison after each coordinated operation,
using the appropriate resulting commit. A new baseline is necessary if the
selected records are intentionally changed. Do not overwrite or recapture a
failing baseline to manufacture a PASS; first investigate with the feature owner.

## What it establishes and its limits

Each capture/comparison requires healthy JSON from `/api/health`, then performs
fresh, non-redirecting GETs to `/api/listings/<id>`, with no-cache request headers,
a fresh random query parameter and a ten-second timeout per request. The query prevents normal URL-keyed caches from replaying
an old successful response. Still verify the production proxy does not cache API
responses or ignore query parameters during the rehearsal.

The stable fields are `id`, `ownerId`, `title`, `category`, `description`, `price`,
`image`, `rentalTerms` and `status`. Extra/volatile fields such as timestamps and
MongoDB internals are ignored. A missing/unpublished record, malformed response,
unhealthy service, origin/selection mismatch or changed stable field fails.

A PASS means these selected public listing fields match the baseline. It does
not independently prove that a restart actually occurred, identify the database,
verify private/draft listings, authenticate an account, test every collection or
prove there was no database reseeding. Pair the output with the operator's
restart/rollout evidence, confirmed image digest, Atlas-target check and review
of the startup/deployment configuration. #267 owns authentication verification.
The CLI's supplied release labels are recorded evidence, not remote attestation.

## Record live evidence before closing #268

- Actual HTTPS URL and UTC time of the coordinated operation.
- Before/after deployed commits and image digests supplied by Samuel/Yutong.
- Operation performed (container/backend restart or redeployment) and responsible
  operator; link the workflow run for an automated rollout.
- Non-secret `CAPTURED` and `PASS` summaries after restart **and** redeployment.
- Intended database confirmed by Omer; existing activity preserved; no automatic
  seed/reset configured. Keep private snapshots and account data out of evidence.

Live comparisons on 15 December 2026 **passed for one selected published listing**
after redeployment and after a separately reported container restart. See the
[live evidence record](268-live-persistence-evidence.md) for release identifiers,
UTC timestamps, operation sources and limits of the operator-reported restart.
Keep #268 open until the evidence is reviewed.

The local regression below restarts a synthetic Express fixture server on the same
port, compares selected records and exercises failure handling. That regression
does not contact Atlas or establish production persistence.

```sh
npm --prefix back-end test -- --grep 'Listing persistence evidence'
```
