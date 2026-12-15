# Live listing persistence evidence (#268)

On 15 December 2026, the read-only [listing persistence checker](listing-persistence.md)
compared one explicitly selected published test listing at
[https://dormshare.duckdns.org](https://dormshare.duckdns.org) against the same
original baseline after a redeployment and after a separately reported container
restart. **Both comparisons passed.** This records selected listing persistence,
not verification of every collection or user journey.

## Baseline and results

The test listing was created through the live application before capture. It was
the sole published listing returned at selection time, ID `1`. The original
baseline was retained throughout both comparisons, without recapture or replacement.
No raw listing/account fields or private snapshot contents are included here.

| Stage | UTC time | Release label | Result |
| --- | --- | --- | --- |
| Original capture | `2026-12-15T20:13:05.656Z` | `6955879fee86cbfc485b31840c7d739fd0ba4bf8` | `CAPTURED`, 1 listing; baseline only |
| After automatic redeployment | `2026-12-15T21:06:36.093Z` | `b6301d5f54b84595e8f8fabaa9a47fe242b06cb4` | `PASS`, 1 listing; all selected stable fields unchanged |
| After Samuel's reported restart | `2026-12-15T21:23:14.773Z` | `b6301d5f54b84595e8f8fabaa9a47fe242b06cb4` | `PASS`, 1 listing; all selected stable fields unchanged |

Compared fields: `id`, `ownerId`, `title`, `category`, `description`, `price`,
`image`, `rentalTerms` and `status`. System timestamps and MongoDB internals are
outside this check. Each comparison required a fresh healthy JSON response from
`/api/health` and a fresh public listing response, with no-cache headers, a unique
query parameter, a timeout and redirects rejected.

## Operation and release evidence

The baseline release was established by
[Deploy run 49635942065](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49635942065),
which recorded commit `6955879fee86cbfc485b31840c7d739fd0ba4bf8` with image digest
`sha256:1aedabf37afed44eefc1a2f2de5897ab4dd29e25e8a1bfb73c790c1b498a690c`
as current at `2026-12-15T20:09:47Z`.

After capture, Samuel's controlled rollout/rollback rehearsal ran, followed by the
successful revert deployment:

- [Failed rollout and verified restore, run 49643073432](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49643073432):
  candidate `3658002d51eb1958254379e32e11358f6ddd7999` failed the deliberate public
  check; the earlier `6955879` image was restored and public HTTPS verification
  passed. The rollout correctly remained failed.
- [Successful automatic redeployment, run 49645761416](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49645761416):
  commit `b6301d5f54b84595e8f8fabaa9a47fe242b06cb4`, image digest
  `sha256:82d1186a6770968dfdf377f2746b78dbd60550ae230f579ff3dae5bf715005bc`. Image identity/local health and
  public HTTPS checks passed; recorded current at `2026-12-15T20:58:41Z`.
  This operation occurred after the original baseline and before the first comparison.
- Samuel subsequently reported, through Sherry, that he had completed a restart.
  The second comparison ran after that report. The exact restart command and UTC
  completion time were not supplied; no independent SSH/container-event inspection
  was performed by this checker. No newer Deploy run was observed before comparison.

Samuel's [operator handoff](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/284#issuecomment-7749645682)
provides the rollout/rollback details. Actions job outcomes and actual image,
restore and public-check output were cross-checked. Restart evidence is the
operator report relayed by Sherry, rather than an Actions run. The post-restart
release label/digest comes from the most recent verified successful deployment;
it is not a new host inspection or remote attestation by the checker.

## Scope and handling

The two comparisons establish that the selected public listing's stable fields
matched the original baseline after these operations. They do not independently
prove database identity/roles, all-collection preservation, authentication or the
restart itself. The intended production Atlas target is `dormshare_production`;
confirmation of actual private runtime settings remains with #265/#266.

Verification performed public GET requests only, without accessing credentials,
editing the listing, seeding, resetting data or controlling the server. The
[release script](../../deploy/release.sh) and Docker startup do not invoke the seed
command. No snapshot was recaptured to manufacture a passing result.

The original hashed snapshot and comparison outputs remain private, outside Git.
Only aggregate outcomes, selected public record ID, timestamps and non-secret
release identifiers are recorded here. Keep #268 open until this evidence and the
operator handoff are reviewed; merge/closure is a separate team action.
