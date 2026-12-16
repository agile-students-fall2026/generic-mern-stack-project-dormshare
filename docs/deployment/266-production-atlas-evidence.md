# Production Atlas verification (#266)

Sherry inspected the existing Atlas project and recorded these observations on
15 December 2026. Omer's setup instructions were merged through
[PR #279](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/279);
this follow-up records the live verification, without replacing his contribution.

## Observed configuration

| Check | Result and source |
| --- | --- |
| Hosting | Existing DormShare cluster shows the Free tier in Atlas. |
| Production database | `dormshare_production` is visible in the connected Data Explorer database list. Only database metadata was inspected; no account documents were opened. |
| Application database user | The dedicated production app user shows only `readWrite@dormshare_production` in Database Users. It has no additional development/test database or administrator role listed. No username/password/URI is recorded here. |
| Droplet network entry | `174.138.61.144/32` is Active in the project IP access list, with no expiration shown. |
| Existing temporary network exception | `0.0.0.0/0` is also Active and expires at `2026-12-16T04:05:31Z` (11:05:31 p.m. New York time on 15 December). This applies to the shared project, including production; access is not currently restricted to the individual IP entries alone. |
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

## Scheduled network follow-up

The temporary global entry was already present for team testing. Sherry explicitly
chose to keep it until its scheduled expiry, `2026-12-16T04:05:31Z`. No access-list
change was made. Keep #266 open for the post-expiry check that this entry is absent
and the permanent Droplet entry and live connectivity remain healthy. The permanent
Droplet entry has no expiry shown and does not depend on the temporary entry.
Do not claim exclusive IP restriction while the global entry is active.

The documentation and live Atlas inspection can be reviewed now. No credentials,
connection strings, raw driver output or account records are part of this evidence.
