# DormShare production runbook (#264)

**Status: preparation draft. No live HTTPS URL or deployed Docker/CI/CD evidence
has been supplied yet.** This guide follows #259/#260. Resolve the pending runtime
contract and replace pending entries with owner-verified instructions as their
PRs merge. Do not treat proposed filenames or commands as an already deployed setup.
The preparation documentation can be reviewed and merged before deployment. Keep
#264 open until the real HTTPS URL and required evidence are added.

## Responsibilities and contract

| Area | Owner and source |
| --- | --- |
| DigitalOcean account, 1 GB Ubuntu Droplet, firewall, SSH access | Hassan, #261 / PR #274 |
| Private runtime settings and production configuration check | Hassan, #265 / PR #273 |
| Docker image, Compose service, frontend assets and deep links | Yutong, #270 / #263 |
| Nginx, production service, deployment and rollback | Samuel, #262 / #272 |
| HTTPS, certificates, public smoke checks and CI | Aayan, #269 / #271 |
| Atlas access and registered-account authentication checks | Omer, #266 / #267 |
| This runbook, final README URL/evidence and listing persistence check | Sherry, #264 / #268 |

The contract follows the [shared proposal in #259](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/issues/259#issuecomment-7610510774),
with the Node 22 update from [PR #278](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/278)
replacing the original Node 20 proposal:

| Setting | Proposed contract / remaining verification |
| --- | --- |
| Node | Node 22 across CI, all Docker stages and `.nvmrc`; the backend requires `>=22`. Tests use native `Promise.withResolvers`, without compatibility shims. Verify the passing CI result for the exact deployed commit. |
| Image layout | Repo-root build context; `back-end/`, `shared/`, `front-end/dist/`, `front-end/public/listing-images/`. |
| Startup | `node back-end/server.js`, `NODE_ENV=production`; no Vite/watch server. |
| Compose | Root `docker-compose.yml`, service `dormshare`, restart `unless-stopped`; packaging still pending. |
| Application port | Container port 3001; publish **only** `127.0.0.1:3001:3001`. The container process must listen on its container interface; current master binds Express to loopback, so #270/#262 must supply and verify the container startup change. |
| Reverse proxy | Host Nginx upstream `http://127.0.0.1:3001`, public 80/443; proposed `deploy/nginx/dormshare.conf`. No competing host app process. |
| Registry | `ghcr.io/agile-students-fall2026/generic-mern-stack-project-dormshare`, `sha-<full commit>` tag. #272 also requires immutable digest identification and retention for rollback; a tag alone is insufficient evidence. |
| Runtime settings | Private `/opt/dormshare/.env`; Compose runtime environment file and `DORMSHARE_IMAGE_TAG` proposed. Confirm interpolation/image-digest contract with #270/#272 before use. |
| CI/CD | Proposed `.github/workflows/ci.yml` and `deploy.yml`. Preserve instructor automation. CI checks every push/PR; only the exact passing master commit may deploy. |

## Prepare the release

1. Build/test/container checks must work before Hassan creates the billable
   Droplet. Every owner submits their own reviewed feature-branch PR. Keep Docker,
   proxy and pipeline implementation with their assigned owners.
2. Confirm Node, lockfiles, Compose names, bind addresses, image/digest selection,
   environment names, trusted proxy handling and CI-to-CD handoff. Check both
   package installs and the required tests, lint, frontend build and Docker build.
3. Hassan provisions the agreed server, verifies key-based access and attaches the
   intended firewall. Keep the app port private, including any IPv6 publication.
   Installation/firewall instructions will be owned by #261; PR #274 is pending.
4. Hassan installs private production configuration; keep signing/recovery keys
   stable across restarts/releases. Omer confirms the intended Atlas database and
   access from the Droplet. Use registered, verified test accounts; disable demo
   login. Never place secrets in Git, image layers, build arguments or CI output.
5. Reuse the configuration check from PR #273 once merged. It validates formats
   offline; it does not prove Atlas permissions or email delivery. The existing
   `db:check` verifies connectivity when explicitly run in the correctly configured
   runtime. Never run Atlas integration tests against the live database.

Master's configuration loader reads `back-end/.env.local` before `back-end/.env`
without overriding existing process variables. A filename such as
`.env.production` is not automatically loaded by that loader. Confirm that Compose
injects the intended private settings into the process. Do not print environments
or use unfiltered `docker inspect` / `docker compose config` in shared evidence.

## First startup and public checks

Samuel owns the production launch using Yutong's reviewed Compose packaging.
After their implementation is merged, confirm paths and the digest selection
contract before using this **proposed command shape**:

```sh
cd /opt/dormshare
docker compose --env-file /opt/dormshare/.env -f docker-compose.yml config --quiet
docker compose --env-file /opt/dormshare/.env -f docker-compose.yml pull dormshare
docker compose --env-file /opt/dormshare/.env -f docker-compose.yml up -d --no-build dormshare
docker compose --env-file /opt/dormshare/.env -f docker-compose.yml ps
```

Images must be built on the CI runner, not the small server. Confirm the selected
release/digest, container status and health without printing configuration values.
Samuel installs Nginx; Aayan configures the actual DuckDNS hostname, HTTPS and
renewal. Verify frontend assets, direct `/browse` and `/inbox` visits, and JSON
`GET /api/health` through the real public HTTPS origin. Have Yutong verify SPA
fallback does not turn missing API/assets into a misleading HTML success.

Omer runs #267's deployed authentication check. Exercise signup/verification,
resend and recovery only with consenting test accounts and controlled email.
Once #268's checker is merged, Sherry captures the selected listing baseline using
[the persistence procedure in PR #275](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/275). Record actual release
identifiers from the deployment owner, not the observer's local Git checkout.

## Automatic deployment and rollback

The following is a required procedure for Samuel's #272 implementation, not an
additional deployment controller supplied by this documentation:

1. Require CI success for the exact master SHA. Feature branches and PRs must not
   deploy to the shared site. Build/publish the tested image and retain its digest.
2. Use the dedicated SSH deployment key with host-key verification, least workflow
   permissions, serialized rollouts and a guard against superseded releases.
3. Retain the previous working image digest and compatible deployment configuration
   before pulling/starting the new release with Compose. Preserve runtime secrets
   and the intended Atlas connection. Never seed/reset during deployment.
4. Gate success on container health **and** public HTTPS frontend/API smoke checks.
   A successful image upload or container launch alone is not a successful deploy.
5. If rollout checks fail, restore the previous working digest/configuration and
   verify its public/container health. Report the rollout as failed even when the
   rollback succeeds. Do not regenerate signing keys or revert/delete database data.
6. Record the actual workflow run, prior/new SHA/digests, public results and rollback
   outcome. Add the exact reviewed rollout/rollback command or workflow location
   here when #272 supplies it; do not improvise a second SSH control system.

After a coordinated restart and after a redeployment, run #268's comparison and
record the non-secret summaries. Application data must remain on Atlas. A restored
container image is not a database restore, and a persistence PASS alone does not
prove all authentication/rental/message journeys work.

## Completion and grading evidence

| Evidence | Owner | Current state |
| --- | --- | --- |
| Actual live HTTPS URL and README link | Aayan / Sherry | Pending |
| Docker implementation PR, live container status and release SHA/digest | Yutong | Pending |
| CI workflow; passing branch-push and PR runs; corrected failing-test gate | Aayan | Pending |
| Passing master update automatically live; failed CI blocked; controlled rollback | Samuel | Pending |
| Production configuration, Atlas target and deployed authentication checks | Hassan / Omer | Pending live verification |
| Listing comparison after restart and after redeployment | Sherry / Samuel | Checker prepared; live evidence pending |
| Final submission explicitly identifies Docker, CI and CD extra credit with links | Sherry / team | Pending |

## Operator evidence handoff

Collect the following non-secret record for each initial deployment, restart,
redeployment and controlled rollback. Keep the record incomplete when an operation
has not happened; a proposed command or a local fixture PASS is not live evidence.

| Field | Evidence to supply |
| --- | --- |
| Operation and UTC time | Initial launch, restart, redeploy or rollback; operator and completion time. |
| Public origin | Actual verified HTTPS URL, shared with Sherry for the README. |
| Before/after release | Actual deployed full Git SHAs and immutable image digests, supplied by Samuel/Yutong. Record the restored version separately after rollback. |
| Pipeline | Actual CI/CD run links for the deployed commit, result, and whether a failed/superseded release was blocked. |
| Runtime health | Container health and public HTTPS frontend/API results; verify assets and direct links. |
| Data/configuration | Omer's non-secret confirmation of intended Atlas target; Hassan's production configuration check result. No secret values or account records. |
| Persistence | #268 capture/comparison summaries after the coordinated restart and redeploy; retain snapshots privately. |
| Recovery outcome | Rollout success, or failed rollout with independently verified rollback health. A recovered site must not turn a failed deployment into a success report. |

If the site is unhealthy, the deployment owner first follows the reviewed rollback
procedure. Do not recapture a failing persistence baseline, reseed to hide missing
data, change the database target, regenerate keys or invent a manual fix in this
runbook. Record the failure and route the implementation correction to its owner.

Replace pending entries only with observed evidence and actual links; no example
hostname or guessed workflow run is a live submission URL. Record UTC timestamps,
verified commit/digest identifiers and non-secret aggregate results. Keep private
snapshots, account data, environment values and raw secret-bearing logs out of Git.
Privately submit the required environment settings to course staff through the
team channel. Hassan owns billing review and removal of paid resources after the
team confirms the grading window is complete.
