# Final pre-launch polish

This release follows [the scoped plan](../design/final-release-polish.md). It
improves behavior that can be checked before live Atlas access.

## Changes and evidence

| Area | Improvement | Verification |
| --- | --- | --- |
| Browser tabs | Generic titles distinguish routes and Requests views without exposing private data. | Direct navigation, links, refresh, unknown routes and sensitive query values. |
| Calendar | Selecting pickup focuses the active return-mode control. | Native keyboard selection and return-date selection at 1280, 390 and 320px. |
| Sign-in | Service failures appear at form level. Valid email remains valid, and input is retained. | Injected 503, email/password retention and exact recovery return destination. |
| Empty marketplace | Unfiltered empty results offer a protected listing action. Filtered misses still offer clearing. | Empty and filtered fixtures, clear action and sign-in destination. |
| Search requests | Superseded searches abort network work. | Caller abort before fetch, during fetch and body reading, existing timeout, session checks and stale-cache protection. |
| Render recovery | Unexpected React render failures show a safe, focused recovery screen. | Test-only injected failure, private-error redaction, retained session, keyboard reload and marketplace navigation at 1280 and 320px. |
| Documentation | Session persistence, setup commands, recovery link and release status match the implementation. | Checked against authSession.js, token lifetime and current scripts and reports. |

The local frontend suite passed all 314 tests, lint and production build. The
launch-polish and render-recovery browser fixtures passed in local Chromium.
Removing the boundary in a temporary negative-control run made the render
recovery test fail on the missing recovery heading. Restoring it passed both
recovery actions. The failure injection lives only in the fixture's Vite
transform, with no trigger in the application or production build.

CI runs these browser fixtures in Chromium and Firefox in addition to the
desktop suite, backend tests, frontend checks, deployment script tests, Docker
build and secret scan. Every check must pass before merge.

## Reproduce

Install both applications with `npm ci`, then from the repository root:

```sh
npx --prefix front-end playwright install chromium
npm --prefix front-end test
npm --prefix front-end run lint
npm --prefix front-end run build
npm --prefix front-end run test:polish
npm --prefix front-end run test:desktop
```

Use `DESKTOP_BROWSER=firefox` after installing Firefox to select that engine.
Optional module and executable overrides are in the
[browser guide](../../front-end/test/browser/README.md).

## Limits

Fixtures use synthetic records and local HTTP servers. They do not connect to
Atlas, send email or modify live provider data. Physical Windows, screen readers
and true browser zoom were not tested. A React error boundary handles render and
lifecycle failures. Event-handler failures, asynchronous errors and ordinary API
failures keep their own handling and are not all caught by that boundary.

Bundle splitting was considered. The baseline JavaScript was about 127kB gzip,
so this release prioritizes cancellation and recovery over adding route-loading
complexity. The final build is about 128kB gzip. Live database, mail, photos,
restart persistence and deployment verification remain in the hosting release.
