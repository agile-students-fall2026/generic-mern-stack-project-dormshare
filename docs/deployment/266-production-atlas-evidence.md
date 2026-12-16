# Production Atlas verification (#266)

Sherry inspected the existing Atlas project and recorded these observations on
15 December 2026. Omer's setup instructions were merged through
[PR #279](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/279);
this follow-up records the live verification, without replacing his contribution.

**Current status:** the user removed the temporary global entry early. The
post-removal Atlas list, public health/data reads and a fresh administrator
connection check from the Droplet all passed. Final documentation review/merge
remains; the earlier #265 ping is not reused as proof of this later network change.

## Initial configuration inspection

| Check | Result and source |
| --- | --- |
| Hosting | Existing DormShare cluster shows the Free tier in Atlas. |
| Production database | `dormshare_production` is visible in the connected Data Explorer database list. Only database metadata was inspected; no account documents were opened. |
| Application database user | The dedicated production app user shows only `readWrite@dormshare_production` in Database Users. It has no additional development/test database or administrator role listed. No username/password/URI is recorded here. |
| Droplet network entry | `174.138.61.144/32` is Active in the project IP access list, with no expiration shown. |
| Initial temporary network exception | At the initial inspection, `0.0.0.0/0` was Active with scheduled expiry `2026-12-16T04:05:31Z` (11:05:31 p.m. New York time on 15 December), applying to the shared project including production. The user later removed it early; the current result is recorded below. |
| Local data separation | `dormshare` and `dormshare_test` are separate database names in the same cluster. The production app user role is limited to `dormshare_production`. |

Atlas observations recorded at `2026-12-15T22:27:53.219479+00:00`. No users, roles, passwords, access-list
entries or databases were changed by this inspection.

## Deployed connection and health evidence

Hassan's [completed #265 operator verification](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/issues/265#issuecomment-7750596515)
records a successful existing read-only Atlas connection/ping check from the
running application container, private-runtime-file matching, and all seven
production preflight checks passing. His final verification release was
`2a6dbf3116158307a535c271cd712b5f56259542`, completed at
`2026-12-15T21:34:10Z`. These are Hassan's operator results, not a new SSH check
performed by Sherry. No seeding or database reset was performed.

The subsequent [Deploy run 49659833589](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49659833589)
started commit `4dbcbcf21d10ddba2c961f0124f0918fdeec15f1` with immutable image digest
`sha256:6e433be1c090a6ae1a8611c63e5d9c85d3cd926f443cf97aa9a23519f0706cbe`.
Container image identity/local health and public HTTPS checks passed; it was
recorded current at `2026-12-15T22:09:55Z`. Sherry independently checked public
`/api/health` at `2026-12-15T22:19:31Z`: HTTP 200 and expected healthy JSON.

The intended runtime database is `dormshare_production`, as supplied privately
to Hassan. The Atlas database/user checks above verify its existence and scoped
role. Public health and the connection script's generic success message alone
cannot establish which database/user the live process selected; keep the private
runtime-target confirmation with the configuration owner, without publishing the URI.
Hassan's [PR #291 review](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/291#pullrequestreview-6361622624)
confirms privately that the running container's URI selects this documented production
database; only a matching/not-matching result was emitted. This is the configuration
owner's confirmation, not an independent inspection of private settings by Sherry.
[The #268 record](268-live-persistence-evidence.md) separately covers one selected
listing surviving restart and redeployment.

## Repeatable operator check

An administrator such as Hassan runs the existing command on the Droplet
**inside the running container**, using the same injected runtime environment
as the service. The restricted `dormshare-deploy` account cannot run `docker exec`;
do not broaden its permissions for this check:

```sh
sudo docker exec dormshare npm --prefix back-end run db:check
```

This administrator command permits a sudo password prompt. Use `sudo -n` only
when the administrator already has suitable non-interactive authorization or a
cached sudo session.

Expected: exit 0 and `Successfully connected to MongoDB Atlas.` Normal
`MongoDB disconnected.` output afterward is expected. This command performs a
connection/ping check; it does not seed, reset, or modify feature records. It does
not by itself prove the user's write role or selected database, which require
the separate configuration checks above. Do not run `test:atlas` or `db:seed`
against production.

## Early manual removal and post-removal checks

The owner initially chose to retain the temporary entry until its scheduled expiry.
He subsequently explicitly authorized early removal and confirmed that he deleted
it himself. This was **manual removal before expiry**, not an observed automatic
expiration. The exact removal instant was not supplied.

At `2026-12-16T01:58:46.237Z`, Sherry inspected the access list after Atlas's
network-change banner cleared and the page was reloaded:

| Check | Observed result |
| --- | --- |
| Global `0.0.0.0/0` entry | Absent |
| Permanent Droplet entry `174.138.61.144/32` | Active; no expiration shown |
| Network-change progress banner | Absent after propagation |
| Other individual entries | Retained; no claim that the Droplet is the project's only allowed IP |

At `2026-12-16T01:59:44.149Z`, independent public checks passed through valid HTTPS:
`/api/health` returned HTTP 200 with healthy JSON, and a cache-busted
`/api/listings` request returned HTTP 200 with two published listings. Only the
aggregate count was recorded. The existing public HTTPS checker also passed.

These results establish the updated list state and public service/data availability.
They do not prove a fresh MongoDB connection from the Droplet, because the running
application may be using an existing connection pool.

## Fresh administrator connection check: PASS

Hassan's [post-removal operator result](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/291#issuecomment-7756449374)
records an actual new connection/ping from inside the running DormShare container
on the Droplet, after Sherry reported the applied access-list removal:

| Field | Operator-confirmed result |
| --- | --- |
| Completion time | `2026-12-16T01:59:47Z` (15 December, 8:59:47 p.m. New York time) |
| Operator/access | Hassan, administrator/root SSH session; no deployment-account permission expansion |
| Executed command | `docker exec dormshare npm --prefix back-end run db:check` (root session, so `sudo` was unnecessary) |
| Result | PASS, exit code `0` |
| Fixed non-secret output | `Successfully connected to MongoDB Atlas.` |

Hassan did not independently inspect the Atlas console; that list-state evidence
is Sherry's observation above. Sherry did not execute this privileged connection
check; it is explicitly attributed to the linked administrator record. The new
connection completed after removal, separately from the earlier #265 ping and
public HTTP checks. No seed, reset, configuration change or credential disclosure
was involved in the administrator check.

The technical #266 verification is complete for the applied manual removal. Keep
PR #291 open for the agreed final review/handoff, then complete issue closure after
the evidence is accepted and merged. The original scheduled expiry is no longer
a verification gate; no automatic-expiry behavior is claimed.

No credentials, connection strings, raw driver output or account records are part
of this evidence. No account/user-role/database changes, seeding, reset or server
restart were performed by Sherry for this check. The global-entry deletion was the
user's explicitly authorized manual action.
