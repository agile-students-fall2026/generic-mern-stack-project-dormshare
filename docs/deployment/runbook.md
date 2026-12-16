# DormShare production runbook (#264)

**Live app: [https://dormshare.duckdns.org](https://dormshare.duckdns.org).**
The evidence below records release `9361f774a5cb65bf87b69420e0e2c3f6fa361a66`
on 15 December 2026. This is a dated record; obtain fresh release metadata before
subsequent tests. Automatic deployment and controlled rollback are verified below.
Authentication (#267) and selected-listing persistence (#268) evidence is reviewed,
merged and the issues are closed. CI and HTTPS owner evidence and the later live
release checks are linked below. The #266 post-removal Atlas observation and fresh
administrator connection check also passed; keep #264 open for final evidence
review/merge and the agreed closure handoff. Docker evidence is complete and #270 is closed,
as recorded in the later container-inspection section below.

## Responsibilities and runtime contract

| Area | Owner and source |
| --- | --- |
| DigitalOcean account, Ubuntu Droplet, firewall, SSH access | Hassan, #261; [Droplet setup](droplet-setup.md) |
| Private runtime settings and configuration check | Hassan, #265 |
| Docker image, Compose service, frontend assets and direct links | Yutong, #270 / #263 |
| Nginx, production service, deployment and rollback | Samuel, #262 / #272 |
| HTTPS, certificates, public checks and CI | Aayan, #269 / #271 |
| Atlas access and registered-account authentication checks | Sherry, #266 / #267; Omer authored the verification tooling in PR #279 |
| Runbook and README evidence | Omer and Sherry, #264; individual contributions remain in the PR history |
| Listing persistence check | Sherry, #268 |

The merged implementation follows #259 with Node 22 agreed in PR #278:

| Setting | Implemented contract |
| --- | --- |
| Node | Node 22 in CI, all Docker stages and `.nvmrc`; backend requires `>=22`. |
| Image | [Dockerfile](../../Dockerfile), repository-root context; includes `back-end/`, `shared/`, `front-end/dist/` and `front-end/public/listing-images/`. Non-root runtime; production dependencies. |
| Startup | `node back-end/server.js`, `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=3001`; no Vite/watch server. |
| Compose | Root [docker-compose.yml](../../docker-compose.yml), service/container `dormshare`, restart `unless-stopped`; publishes only `127.0.0.1:3001:3001`. |
| Reverse proxy | Host Nginx on public 80/443, upstream `http://127.0.0.1:3001`; [site and HTTPS instructions](../../deploy/nginx/README.md). No competing host app process. |
| Registry | `ghcr.io/agile-students-fall2026/generic-mern-stack-project-dormshare`; tag `sha-<full commit>`, runtime pinned to the published `sha256` digest. |
| Runtime settings | Private `/opt/dormshare/.env`, injected by Compose. Release selection is separate in `/opt/dormshare/.deploy/release.env`. |
| CI/CD | [CI workflow](../../.github/workflows/ci.yml) and [Deploy workflow](../../.github/workflows/deploy.yml); instructor automation preserved. Only a successful master-push CI run for the exact selected commit may deploy. |

CI covers backend tests, frontend lint/tests/build, Docker build/layout and
environment-file exclusion, and deployment-script regressions without production
credentials. CD requires repository secrets `DROPLET_HOST`, `DROPLET_USER`,
`DROPLET_SSH_KEY`, `DROPLET_KNOWN_HOSTS`, and repository variable
`DEPLOY_PUBLIC_URL=https://dormshare.duckdns.org`. Keep secret values private.

## Server and configuration preparation

Hassan owns the Droplet at `174.138.61.144` and private production settings.
Samuel owns Docker, Nginx and deployment-user access. Follow the
[provisioning guide](droplet-setup.md) and [Nginx guide](../../deploy/nginx/README.md).
The deployment account needs non-interactive authorization for the Docker
operations in the reviewed release script. An arbitrary `docker exec`, such as
#266's connection check, is an administrator operation; do not broaden the
restricted deployment account's permissions for it.

The intended Atlas database is **`dormshare_production`**, with a dedicated user
restricted to `readWrite` on that database and network access from
`174.138.61.144/32`. Sherry and Hassan verify the actual runtime target and roles;
public health alone does not establish database identity. Keep local development
on `dormshare` and tests on the separate test database.

Hassan installs `/opt/dormshare/.env` privately using
[the production example](../../back-end/.env.production.example). Preserve this
file and stable signing/recovery keys across releases. Compose enforces production
mode and `DEMO_LOGIN_ENABLED=false`. The configuration check is:

```sh
npm --prefix back-end run config:check:production
```

Run it only with the intended private settings injected. It checks formats without
contacting external services. `db:check` is a separate, explicit connectivity
check; never run Atlas integration tests against production. The loader reads
`back-end/.env.local` before `back-end/.env` without overriding process variables;
`.env.production` is not automatically loaded.

Keep secrets out of Git, image layers and build arguments. Do not share environment
values, unfiltered `docker inspect` / `docker compose config`, or raw secret-bearing
logs as evidence. Normal startup initializes database infrastructure; it does not
automatically seed feature records.

## HTTPS and first startup

Aayan configures `dormshare.duckdns.org`, certificates and renewal with Samuel.
On a fresh server, issue the certificate through a plain HTTP bootstrap site
**before** installing the full HTTPS configuration: `nginx -t` otherwise fails
on missing certificate files. Follow the
[certificate and renewal procedure](../../deploy/nginx/README.md#https-and-renewal-269),
including `certbot renew --dry-run` and the `certbot.timer` check. A successful
HTTPS request does not itself prove automatic renewal.

Images are built on the GitHub runner, not the Droplet. Use the existing
[release script](../../deploy/release.sh). Its interface, run by Samuel on the
configured Droplet, is:

```sh
cd /opt/dormshare
bash deploy/release.sh deploy 'FULL_40_CHARACTER_COMMIT_SHA' 'sha256:IMAGE_DIGEST'
```

Replace both arguments with the exact passing CI commit and published digest.
The workflow supplies temporary GHCR authentication before deployment and keeps
it available through rollback. A manual operator must first arrange registry
access if the image requires it; do not publish tokens.

The script preserves `.env`, checks out the selected commit, and passes both
`.env` and `.deploy/release.env` to `sudo -n docker compose`. The release file
contains only `DORMSHARE_IMAGE_TAG=sha-<full-sha>@sha256:<digest>`. It pulls and
starts that image, checks container image identity and local API health.
Checking out Nginx source does not automatically install or reload the host site;
proxy changes still follow Samuel's Nginx procedure.

Run the public check from a trusted checkout/laptop or the runner:

```sh
bash deploy/public-check.sh https://dormshare.duckdns.org
```

It requires valid HTTPS, HTTP 200 with `{"status":"ok"}` at `/api/health`, and
DormShare HTML at `/` and `/inbox`, without following redirects. Yutong also
verifies assets, `/browse`, and missing API/asset responses under #263. Once public
verification passes, the workflow records the pending release on the Droplet:

```sh
bash deploy/release.sh commit
```

This command rechecks image identity/local health. Use the workflow for routine
releases so its public-check gate is retained.

## Automatic deployment and rollback

The merged Deploy workflow:

1. Requires CI success for a push to master in this repository, selects its exact
   full SHA, serializes production rollouts and skips a superseded commit.
2. Builds/publishes the image with source/revision labels and records its immutable
   digest. Uses the dedicated SSH key and verified host keys to reach the Droplet.
3. Supplies GHCR login through standard input and runs `release.sh deploy` for
   that SHA/digest. `.deploy/previous` retains the earlier release; `pending` holds
   the candidate. Release records contain only a SHA and digest, never secrets.
4. Requires public HTTPS checks before `release.sh commit` writes `.deploy/current`.
5. Restores the previous digest and tracked deployment files if startup or later
   verification fails, checks the restored service and reports the rollout as
   **failed**, even after successful recovery. GHCR logout happens after recovery.

For a coordinated manual rollback, Samuel uses the same script with registry
access available as described above:

```sh
cd /opt/dormshare
rollback_status=0
bash deploy/release.sh rollback || rollback_status=$?
if [ "$rollback_status" -eq 10 ]; then
  bash deploy/public-check.sh https://dormshare.duckdns.org
else
  echo "Restore not verified; release.sh exit $rollback_status"
  exit 1
fi
```

Exit **10** deliberately means the previous release was restored with matching
image identity and local health; an explicit successful rollback also returns 10.
Exit **11** means restoration failed; **12** means no previous release exists.
Exit **0** is normal deploy/commit success; **1** is an early failure and **2**
invalid arguments. Public verification must pass before claiming recovery.
The restored release is recorded as current. Rollback does not restore database
contents, regenerate secrets or seed/reset data.

Record prior/new/restored SHAs, digests, operation times and workflow results for
the controlled rollback rehearsal. Script regression tests or a successful deploy
with rollback steps skipped are not live rollback evidence.

## Live verification and evidence

These links explicitly identify **Docker, CI and CD extra-credit** implementation
and observed deployment. GitHub workflow outcomes and the public HTTP checks below
were independently verified during this update. Aayan's certificate-renewal results
and Yutong's local/container checks are attributed to their linked operator records;
they are not presented as a new server inspection by Sherry.

| Evidence | Verified record / remaining work |
| --- | --- |
| Live HTTPS origin | [dormshare.duckdns.org](https://dormshare.duckdns.org); public health, frontend and `/inbox` checks passed for the recorded release. |
| Docker implementation and live container | [PR #277](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/277); [PR #295](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/295) records Yutong's rebuilt image/Compose startup and local deep-link/cache checks. [Deploy run 49683187628](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49683187628) verifies the live container image identity and local/public health for the recorded #295 release below. The [closed #270 operator record](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/issues/270#issuecomment-7755459154) supplies the later live-container inspection below. |
| CI implementation and deployed-commit PASS | [PR #278](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/278); [CI run 49627555262](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49627555262), completed `2026-12-15T19:32:45Z`, for `9361f774a5cb65bf87b69420e0e2c3f6fa361a66`. |
| CD implementation and automatic live deployment | [PR #281](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/281); [Deploy run 49628515515](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49628515515), completed `2026-12-15T19:33:35Z`; not superseded. Publication, remote startup, public checks and recording the current release succeeded. |
| Subsequent master update automatically deployed | [Passing CI run 49635754670](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49635754670); [PR #283](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/283); [Deploy run 49635942065](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49635942065), completed `2026-12-15T20:09:51Z`, deployed `6955879fee86cbfc485b31840c7d739fd0ba4bf8`. Image identity/local health, public HTTPS checks and recording the current release succeeded; not superseded. This rollout preceded the #268 listing baseline, so it is not that task's after-redeployment evidence. |
| HTTPS and renewal | [PR #282](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/282); Aayan's [closed #269 operator evidence](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/issues/269#issuecomment-7754942475) reports a passing `certbot renew --dry-run`, active `certbot.timer` (next run `2026-12-16T07:59Z`), and certificate validity through 15 March 2027. Independent public HTTPS/redirect results are recorded below. |
| Deliberately failing CI, no deployment | Commit `1d695b1aa7891ece49223fe7ff0bd98481d5c183` failed the deployment-script test and aggregate CI result in [PR run 49641260178](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49641260178) and [branch-push run 49641186856](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49641186856); no Deploy run exists for that SHA. This is feature-branch evidence, not a failed-master-CI rehearsal. The workflow also requires successful CI and a master push. Aayan's [closed #271 evidence](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/issues/271#issuecomment-7754770800) supplies the successful feature-push/PR and earlier failure/correction runs listed below. |
| Controlled live rollback | [Deploy run 49643073432](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49643073432) failed the deliberate public check for candidate `3658002d51eb1958254379e32e11358f6ddd7999`, then restored `6955879fee86cbfc485b31840c7d739fd0ba4bf8` with matching image/local health and a passing public HTTPS check at `2026-12-15T20:46:20Z`. Candidate recording was skipped; GHCR logout followed recovery. The job correctly remained failed. |
| Production configuration, Atlas and authentication | Hassan's [#265 evidence](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/issues/265#issuecomment-7750596515) records the configuration, connectivity, email and authentication checks. Sherry's [Atlas evidence PR #291](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/291) documents the Atlas follow-up checks; consult the PR for review status and remaining work. The merged [live authentication evidence](267-live-auth-evidence.md), approved by Omer, records the separate browser and automated sources; [#267 is closed](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/issues/267#issuecomment-7754979282). The owner's manual global-entry removal and Hassan's fresh post-removal connection check both passed, as recorded below; #266 awaits the agreed final documentation review/merge and closure handoff. |
| Listing persistence | [Checker and procedure](listing-persistence.md) merged via [PR #275](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/275). One selected listing matched its original `2026-12-15T20:13:05Z` baseline after redeployment (`21:06:36Z`) and after Samuel reported a separate container restart (`21:23:14Z`), both on release label `b6301d5`. [PR #288](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/288) records the #268 results and provenance: restart confirmed through Sherry; exact restart time/command not supplied, with no independent host inspection. Samuel approved the evidence PR and [#268 is closed](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/issues/268#issuecomment-7754983031). |


### Docker operator inspection and later deployment

The [closed #270 evidence](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/issues/270#issuecomment-7755459154)
records a read-only administrator inspection at `2026-12-16T01:09:36Z` of the
actual live Droplet container. These runtime settings are operator-reported;
Sherry independently checked the linked workflow results and deployment output,
without performing another privileged host inspection.

| Field | Recorded result |
| --- | --- |
| Deployed revision | `eaf9565726580dc92df23f55832cb25071e2c251` (merged #294) |
| Immutable image digest | `sha256:3ec7a86ff2c37b20455984053c921b66a1e7863e9f73bf5d44236b1c63a1fe88` |
| Container state | Running and healthy |
| Runtime user and Node | `node`; Node `v22.24.0` |
| Startup and restart policy | `node back-end/server.js`; `unless-stopped` |
| App publication | Host loopback only: `127.0.0.1:3001` |
| Production configuration | Production mode and disabled demo login confirmed as booleans only |

[Master-push CI 49689701410](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49689701410)
passed for that exact commit. [Deploy run 49689821377](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49689821377)
verified image identity, local health and public HTTPS before recording it current
at `2026-12-16T01:07:56Z`; it was not superseded. The actual deployment output's
SHA/digest matches the operator record. The existing public HTTPS checker also
passed independently when preparing this documentation follow-up.

This completes the linked Docker build/local-startup/live-container evidence for
#264. It does not claim live photo upload, camera or photo-file persistence tests:
those remain separate under #290/#293.

### CI push, PR and failure/correction record

Aayan's [#271 handoff](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/issues/271#issuecomment-7754770800)
links these runs. Their conclusions, trigger events and head SHAs were checked
against GitHub Actions. The earlier failure/correction pair is separate from
Samuel's deliberately failing branch test and controlled rollout rehearsal.

| Demonstration | Actions run | Observed result |
| --- | --- | --- |
| Initial feature-push failure | [49193348805](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49193348805) | `push`, `feature/271-ci`, commit `0f2e58c19a524bff7d3499cc7d4df7d5958f29a7`, failure |
| Corrected feature push | [49193756185](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49193756185) | `push`, same branch, commit `9376a842c1f7e88b81aecc37a09dc601f398cf82`, success |
| Later successful feature push | [49354486037](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49354486037) | `push`, commit `0dc5637080da6c0b2f58630b33d54000fe2b875b`, success |
| Successful PR build/test | [49354506601](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49354506601) | `pull_request`, same commit `0dc5637`, success |

### Later deployed frontend and public verification

[PR #295](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/295)
merged as `5c33a149a2634e68f74c942fa9dce2afd46d02ba`.
[Master-push CI 49683043829](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49683043829)
passed, followed by [Deploy run 49683187628](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49683187628).
Actual deployment output verified image identity/local health and public HTTPS,
then recorded this release current at `2026-12-16T00:25:50Z`; it was not superseded.
Its immutable image digest is
`sha256:ed2ffcee1d560c1996c02d0a2d4245ef2d9c862cdceb8c6c26e1052b94a8f37e`.
This is a dated release snapshot rather than a promise it remains current forever.

Sherry independently checked the public origin at `2026-12-16T00:54:28Z`
(15 December in New York), and the existing public HTTPS checker also passed:

| Public check | Observed result |
| --- | --- |
| `/api/health` | HTTP 200 and expected healthy JSON through valid HTTPS |
| `/`, `/browse`, `/inbox` | HTTP 200, DormShare app shell, `Cache-Control: no-cache` |
| Referenced hashed JavaScript and CSS | HTTP 200 with correct content types and `public, max-age=31536000, immutable` |
| Missing asset, listing image and API route | HTTP 404; no misleading app-shell response |
| HTTP `/browse` | HTTP 301 to the same path on the HTTPS origin |

These read-only checks complement Yutong's owner-reported local/container results;
no restart, redeployment, secret inspection, database reset or production write was
performed for this documentation update. That snapshot preceded the owner's later manual global-entry removal and the
successful fresh administrator connection check, both recorded below.

Published image repository:
`ghcr.io/agile-students-fall2026/generic-mern-stack-project-dormshare`

Immutable digest recorded by the successful Deploy run:
`sha256:78cf342f90bd2ef0cc9ad19797565849cc14bf8c208abeb99bcc4f5fa2e56038`

The run recorded that release as current at `2026-12-15T19:33:31Z`. Obtain fresh
release metadata from the deployment owner/run before subsequent tests; the
observer's local Git HEAD does not establish what is running remotely.

The subsequent master update `6955879fee86cbfc485b31840c7d739fd0ba4bf8` was
recorded as current at `2026-12-15T20:09:47Z`, with digest
`sha256:1aedabf37afed44eefc1a2f2de5897ab4dd29e25e8a1bfb73c790c1b498a690c`.
Its rollback steps were skipped. The later controlled rehearsal supplies rollback
evidence:

| Release | Full commit | Immutable image digest |
| --- | --- | --- |
| Prior/restored | `6955879fee86cbfc485b31840c7d739fd0ba4bf8` | `sha256:1aedabf37afed44eefc1a2f2de5897ab4dd29e25e8a1bfb73c790c1b498a690c` |
| Deliberately failed candidate, PR #286 | `3658002d51eb1958254379e32e11358f6ddd7999` | `sha256:72cd6a3abbe9033ddd1b9714c14e768daf70d5699195aa0631218e269ddfe4d2` |
| Successful revert deployment, PR #287 | `b6301d5f54b84595e8f8fabaa9a47fe242b06cb4` | `sha256:82d1186a6770968dfdf377f2746b78dbd60550ae230f579ff3dae5bf715005bc` |

After the intentional failure was reverted, [Deploy run 49645761416](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49645761416)
started the revert release, passed local/image and public HTTPS checks, and
recorded it as current at `2026-12-15T20:58:41Z`; the run completed successfully at
`20:58:44Z`. This deployment occurred after the #268 baseline and supports its
after-redeployment comparison. The separate operator-reported restart comparison
is recorded in the #268 evidence PR linked above.

Samuel's [operator handoff comment](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/284#issuecomment-7749645682)
links these runs and confirms the earlier Droplet state. The results above were
cross-checked against Actions job outcomes and actual restore/public-check output,
rather than command text echoed in logs. The failed branch/PR CI run demonstrates
CI rejecting its deliberate test failure and no deployment for that commit; the
successful-master-CI condition is additionally enforced in the reviewed workflow.

## Final evidence review and remaining Atlas result

The previously merged evidence has the following review record:

| Area | Review / source |
| --- | --- |
| CI and HTTPS references | Aayan [approved #294 at 9c44f93](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/294#pullrequestreview-6363107572), confirming his run links and commits match. |
| Authentication | Omer approved the merged #292 evidence; #267 is closed. |
| Listing persistence | Samuel approved the merged #288 evidence; #268 is closed. |
| Docker runtime | #270 is closed with the linked administrator inspection and matching successful pipeline above. |
| This documentation follow-up | Hassan approved the original Docker addition at `009b2d6` in [PR #296](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/296). The later Atlas result now added requires a fresh final review before merge. |
| Final Atlas network result | PASS after manual removal. Following Atlas propagation/reload at `2026-12-16T01:58:46Z`, Sherry observed `0.0.0.0/0` absent and `174.138.61.144/32` Active; public health/listing reads passed at `01:59:44Z`. Hassan's [fresh administrator result](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/291#issuecomment-7756449374) confirms in-container `db:check` PASS, exit 0, at `01:59:47Z`. His privileged connection result and Sherry's console/public observations remain separately attributed in [PR #291](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/291). This proves the applied removal workflow, not natural expiry. |

The Atlas verification evidence is complete: the global entry was removed early
by the owner, and the permanent entry/public checks/fresh Droplet connection all
passed afterward. Hassan's command ran in an administrator/root SSH session,
`docker exec dormshare npm --prefix back-end run db:check`; `sudo` was unnecessary
for that root session. The fixed non-secret output was
`Successfully connected to MongoDB Atlas.` No private runtime values were exposed.

Obtain fresh peer review of the final documentation commits and merge the accepted
evidence before closing #264/#266. Keep #291 and this #264 follow-up open for that
handoff; the original expiry time is no longer a gate. Do not label the event as
automatic expiry or present the public health result as the fresh connection test.
#260's remaining acceptance and #290's photo
checks stay with their owners; completing the documentation does not close them.

## Persistence and operator handoff

Sherry uses [the read-only #268 procedure](listing-persistence.md) against selected
published test listings, created through a registered verified account before
capture. Coordinate restart and redeployment with Samuel and confirm the Atlas
runtime target with Hassan. Compare after each operation without editing the selected records
or replacing a failing baseline. Keep snapshots private and outside Git. A capture
alone is not a persistence PASS.

Collect this non-secret record for each restart, redeployment and rollback:

| Field | Evidence to supply |
| --- | --- |
| Operation | Responsible operator and UTC completion time; distinguish restart, redeploy and rollback. |
| Release | Before/after full SHAs and immutable digests; restored release separately after rollback. |
| Pipeline | Actual CI/CD run links, result and whether a failed/superseded release was blocked. |
| Runtime | Container/image identity, local health and public HTTPS results; asset/direct-link checks. |
| Configuration | Owner confirmation of intended Atlas target and configuration check; no secret values or account records. |
| Persistence | Non-secret capture/comparison summaries after restart and after redeployment, alongside operation evidence. |
| Recovery | Failed rollout and independently verified restore health; a recovered failed rollout remains a failed rollout. |

If health or persistence fails, preserve the evidence and route the correction to
its owner. Do not reseed, switch databases, regenerate keys or recapture a failing
baseline to hide missing data. Authentication/rental/message journeys need their
own checks; a listing comparison does not cover them.

Privately submit required environment settings to course staff through the team
channel. Hassan owns billing review and removal of paid resources after the team
confirms the grading window is complete.
