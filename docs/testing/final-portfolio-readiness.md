# Final portfolio readiness audit

This record covers the local audit fixes on the final portfolio branch. DormShare remains a class group project with later portfolio maintenance. The live service and original attribution are linked from the root README.

Independent review found four current gaps: report receipts promised a moderation service that does not exist, the legacy marketplace browser check compared query strings by order, tracked dependencies matched real advisories, and four manufacturer photographs lacked established reuse permission.

Reports now say **Report recorded**. The form, receipt and community rules explain that there is no active moderation service or promised review or response. Old stored statuses remain compatible. Browser coverage checks an old report, failed receipt reads, retry, reload and a new submission.

The marketplace script resolves Playwright from the frontend package. Its return check asserts the pathname, parsed category and sort parameters. Query order does not affect the result. `npm run test:marketplace` runs all four focused checks after a build. The report checks run in both browser jobs in CI, alongside the existing photo checks. The focused marketplace command also runs in Chromium CI.

Mongoose is locked to 9.13.5 with a declared minimum of `^9.13.5`. The existing development Glob override is 15.0.14. npm regenerated the lockfile. No new application dependency was added. The unused Python course event logger, Pipfile, lockfile and requirements export were retired. Their originals remain in [Git history](../project-history.md).

Four permitted photographs replace the manufacturer assets. The 11-row [credit record](../media-credits.md) names each author, source, license and display conversion. Four fixed legacy image URLs return a same-origin 302 with no-cache. Shared aliases also select the matching credit. Uploads, placeholders, unknown paths and look-alike credit paths retain their previous behavior. No query parameter can supply a redirect target.

The README and backend guide document permanent listing deletion, unresolved-rental protection and retained rental, review and chat history. This local audit does not claim successful production deletion.

## Local evidence

Checks used Node.js 22.24.0 and isolated synthetic data. The backend used a fresh separate dependency install with Mongoose 9.13.5 and Glob 15.0.14. No production credentials, email, database writes or private accounts were used.

| Check | Result |
| --- | --- |
| `npm --prefix back-end test` | 945 passed |
| `npm --prefix back-end run test:coverage` | 945 passed; 98.35% statements/lines, 92.74% branches, 96.77% functions |
| `npm --prefix front-end test` | 328 passed |
| `npm --prefix front-end run lint` | Passed |
| `npm --prefix front-end run build` | Passed |
| `npm --prefix front-end run test:marketplace` | Four checks passed in Chromium, from the repository root and frontend directory |
| `npm --prefix front-end run test:reports` | Passed in Chromium at 1280px and 320px |
| `npm --prefix front-end run test:reference-photos` | Passed in Chromium at 1280px and 320px; all 11 canonical and four legacy images decoded with matching labels and credits |
| `npm --prefix front-end run screenshots:marketplace` | Regenerated all three synthetic screenshots; visually inspected desktop catalog, phone catalog and listing detail |
| `node front-end/test/browser/quality-ux.mjs` | Eight Chromium workflow checks passed, including report retry and text submission |
| `node --test deploy/test/*.test.cjs` | 24 passed |
| `npm audit` in each Node application | Zero advisories in either current lockfile |

The root operator separately verified repository protection: `master` requires the GitHub Actions CI result and an up-to-date branch, uses pull requests with zero required human approvals, enforces administrators, and blocks force pushes and branch deletion. Secret scanning, push protection and dependency alerts are enabled. Two secret alerts were triaged as synthetic test fixtures. This does not claim that GitHub has cleared the dependency graph before the updated manifests merge and rescan.

## Limits

Firefox could not start on this Mac because its installed headless browser reported `Could not find profile folder`. The same failure occurred with an explicit temporary directory. Firefox results remain for Linux CI. The local Docker daemon was unavailable, so the production image build remains for CI. Atlas integration tests and live deletion were not run in this task. The operator owns final branch review, exact-release deployment verification and any controlled live deletion check.
