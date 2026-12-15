# DormShare production runbook (#264)

**Live app: [https://dormshare.duckdns.org](https://dormshare.duckdns.org).**
The evidence below records release `9361f774a5cb65bf87b69420e0e2c3f6fa361a66`
on 15 December 2026. This is a dated record; obtain fresh release metadata before
subsequent tests. Live persistence comparisons, controlled rollback and remaining
owner checks are pending. Keep #264/#268 open until their required evidence is complete.

## Responsibilities and runtime contract

| Area | Owner and source |
| --- | --- |
| DigitalOcean account, Ubuntu Droplet, firewall, SSH access | Hassan, #261; [Droplet setup](droplet-setup.md) |
| Private runtime settings and configuration check | Hassan, #265 |
| Docker image, Compose service, frontend assets and direct links | Yutong, #270 / #263 |
| Nginx, production service, deployment and rollback | Samuel, #262 / #272 |
| HTTPS, certificates, public checks and CI | Aayan, #269 / #271 |
| Atlas access and registered-account authentication checks | Omer, #266 / #267 |
| Runbook, README URL/evidence and listing persistence check | Sherry, #264 / #268 |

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
The deployment account needs non-interactive `sudo -n docker` access.

The intended Atlas database is **`dormshare_production`**, with a dedicated user
restricted to `readWrite` on that database and network access from
`174.138.61.144/32`. Omer/Hassan must confirm the actual runtime target and roles;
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
and observed deployment. Outstanding owner checks remain listed separately.

| Evidence | Verified record / remaining work |
| --- | --- |
| Live HTTPS origin | [dormshare.duckdns.org](https://dormshare.duckdns.org); public health, frontend and `/inbox` checks passed for the recorded release. |
| Docker implementation | [PR #277](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/277); exact running image checked by the successful Deploy run below. Yutong supplies remaining asset/direct-link evidence under #263/#270. |
| CI implementation and deployed-commit PASS | [PR #278](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/278); [CI run 49627555262](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49627555262), completed `2026-12-15T19:32:45Z`, for `9361f774a5cb65bf87b69420e0e2c3f6fa361a66`. |
| CD implementation and automatic live deployment | [PR #281](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/281); [Deploy run 49628515515](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49628515515), completed `2026-12-15T19:33:35Z`; not superseded. Publication, remote startup, public checks and recording the current release succeeded. |
| Subsequent master update automatically deployed | [PR #283](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/283); [Deploy run 49635942065](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49635942065), completed `2026-12-15T20:09:51Z`, deployed `6955879fee86cbfc485b31840c7d739fd0ba4bf8`. Image identity/local health, public HTTPS checks and recording the current release succeeded; not superseded. This rollout preceded the #268 listing baseline, so it is not that task's after-redeployment evidence. |
| HTTPS implementation | [PR #282](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/282); public HTTPS verified. Aayan supplies renewal dry-run/timer evidence under #269. |
| CI failure and PR/push demonstrations | Remaining #271/#272 evidence: relevant PR/branch runs and a failing-test run blocked from deployment, followed by its corrected passing run. An image-publication failure is not evidence of a failed CI gate. |
| Controlled live rollback | Pending Samuel's #272 rehearsal with prior/candidate/restored digests and public recovery checks. Rollback steps were skipped in the successful run above. |
| Production configuration, Atlas and authentication | Hassan/Omer supply live #265/#266/#267 results for the intended database and registered verified accounts, signup/resend/recovery and disabled demo login. Trusted proxy/client-IP handling remains an owner follow-up noted in the Nginx guide. |
| Listing persistence | [Checker and procedure](listing-persistence.md) merged via [PR #275](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/275). Live comparison after **both restart and redeployment** remains pending under #268. |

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
Its rollback steps were also skipped; it does not establish controlled rollback.

## Persistence and operator handoff

Sherry uses [the read-only #268 procedure](listing-persistence.md) against selected
published test listings, created through a registered verified account before
capture. Coordinate restart and redeployment with Samuel and confirm the Atlas
target with Omer. Compare after each operation without editing the selected records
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
