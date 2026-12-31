# Browser regression checks

## Complete usability journeys

Build the frontend, then run `npm --prefix front-end run test:usability` from the
repository root. The suite uses synthetic local accounts and Express stores. CI
runs Chromium and Firefox. It covers guest date and review detours, listing work
protection, unsent chat drafts, counter offers, pending-extension returns and
overdue Lending filters. `DESKTOP_BROWSER` selects the engine and
`BROWSER_EXECUTABLE` optionally selects a compatible executable.

The lifecycle fixture serves the production build, while the other checks use
Vite. No live email, Atlas or provider credentials are needed. Chat text drafts
remain in page memory, are scoped to the current account, and are cleared by
reload or sign-out. They are not stored in localStorage or sessionStorage.

## Guest rental intent

`guest-intent.mjs` runs local synthetic accounts at 1280, 390 and 320 pixels. It
checks selected dates through Save signup and Message sign-in, filtered browse
context through owner reputation and reload, blocked guest ranges, and typed
calendar dates with manual month navigation. It blocks external requests and
requires no provider credentials or database.

Run `node front-end/test/browser/guest-intent.mjs` from the repository root.
`DESKTOP_BROWSER`, `BROWSER_EXECUTABLE` and `PLAYWRIGHT_MODULE` work as below.

## Launch polish and render recovery

`npm --prefix front-end run test:polish` runs the real app against local synthetic
fixtures. It checks route titles, calendar keyboard focus, sign-in failure states
and recovery from an injected render failure. CI runs it in Chromium and Firefox.
Use `DESKTOP_BROWSER` and `BROWSER_EXECUTABLE` as described below.

The render test injects its failure through a test-only Vite transform. There is
no crash trigger in the application or production build. It checks a safe error
screen, focus, retained stored session, reload and marketplace navigation at
1280px and 320px. The boundary handles React render and lifecycle errors; API
failures still use their existing retry behavior.

## Desktop experience

`desktop-experience.mjs` starts Vite and an isolated Express fixture API. It checks
162 route and viewport combinations, plus search, keyboard navigation, focus,
messaging, scrolling and dialogs. It uses synthetic data and blocks external
requests. It requires no database, provider credentials or production build.

From the repository root, after installing both applications:

```sh
npx --prefix front-end playwright install chromium
npm --prefix front-end run test:desktop
```

CI runs the suite with Chromium and Firefox on Linux. To use Firefox locally,
install it with `npx --prefix front-end playwright install firefox` and run
`DESKTOP_BROWSER=firefox npm --prefix front-end run test:desktop`.

Optional variables include `SCREENSHOT_DIR` for screenshots, `DESKTOP_METRICS` for
a JSON report, `PLAYWRIGHT_MODULE` for a separate Playwright install, and
`BROWSER_EXECUTABLE` for a compatible browser executable. The coverage and limits
are described in [the desktop report](../../../docs/testing/desktop-experience.md).

`desktop-inbox.mjs` covers split messaging, history, stale sidebar responses,
drafts and responsive transitions. `scripts/desktop-marketplace.browser.mjs`
covers sorting, empty and failed results, item dates and authentication gates.
These focused checks also use local fixtures and can use `PLAYWRIGHT_MODULE`.

Build first with `npm --prefix front-end run build`, then run
`npm --prefix front-end run test:marketplace` from the repository root. From
`front-end`, run `npm run test:marketplace`. This command serves the built React
app through Express and runs all four focused marketplace checks. It resolves
Playwright from the frontend package by default. `PLAYWRIGHT_EXECUTABLE` can
select a compatible Chromium executable. Filter-return assertions compare the
pathname and parsed query parameters, including the selected category and sort.

`npm --prefix front-end run test:reports` checks the real React form, community
rules and receipts with local synthetic reports at desktop and phone widths.
It covers an old stored status, receipt load failure/retry, reload and a new
submission. No active moderation or response is promised. `DESKTOP_BROWSER`,
`BROWSER_EXECUTABLE` and `PLAYWRIGHT_MODULE` select the browser as above.

## Unread navigation (#298)

`unread-navigation.mjs` runs the real React app and local Express API with synthetic
accounts. It checks red notification/message badges at 1280, 390 and 320 pixels,
read/unread and read-all updates, incoming replies, reload, hidden conversations,
sign-out and account switching. It does not connect to Atlas or send real messages.

```sh
PLAYWRIGHT_MODULE=/tmp/dormshare-browser/node_modules/playwright/index.mjs node front-end/test/browser/unread-navigation.mjs
```

Set `BROWSER_EXECUTABLE` to an installed Chrome executable if needed. Screenshots
are written to `/tmp/dormshare-298-<width>.png`. Installation instructions below
also apply to this script.

## Mobile focus checks

`mobile-focus.mjs` starts the real app and Express API with synthetic fixtures. It needs no Mockaroo key or live records. It checks native Tab and Shift+Tab through six affected views at 320 by 500, 390 by 500, and 320 by 203px. A focused control must have a visible portion above the fixed phone bar.

The main desktop suite uses the pinned project dependency. Older scripts can
also use a separate Playwright installation:

```sh
npm install --prefix /tmp/dormshare-browser playwright
/tmp/dormshare-browser/node_modules/.bin/playwright install chromium
```

From the repository root:

```sh
PLAYWRIGHT_MODULE=/tmp/dormshare-browser/node_modules/playwright/index.mjs node front-end/test/browser/mobile-focus.mjs
```

`PLAYWRIGHT_MODULE` can point to another installed Playwright module. `FRONTEND_ROOT` can point to a disposable combined frontend checkout. The check starts and stops its own loopback servers and browser. It does not change the normal `npm test` command or project dependencies.

This is a focused regression for fully obscured keyboard focus. It does not establish physical-keyboard behavior, screen-reader support, full textarea visibility, a complete accessibility audit, or real 400% browser zoom. The broader audit evidence is recorded separately under `docs/design/`.


## Messaging references (#253)

`message-references.mjs` starts isolated React and Express fixture servers. It
covers Quick Borrow recipient selection/reuse, keyboard removal, delayed send
failure/retry, sent history/reload, source isolation, listing/booking/item actions
and the other participant at desktop and 390px widths. It uses no Atlas or email.

```sh
PLAYWRIGHT_MODULE=/tmp/dormshare-browser/node_modules/playwright/index.mjs node front-end/test/browser/message-references.mjs
```

Use `BROWSER_EXECUTABLE` only when a separate supported browser executable is
needed. For manual checks with a connected browser, run
`REFERENCE_UI_ONLY=1 node front-end/test/browser/message-references.mjs`, open the
printed loopback URL and use the demo accounts. Ctrl+C closes both fixture servers.
The product owner verified the complete standalone script at 1280px and 390px
on functional commit `8aff76e`. After integrating #250, rerun this command on
the updated branch. Combined unit/integration results are recorded in the #253 design.


## Requests flow

`requests-flow.mjs` runs local React and Express servers with disposable fixture
accounts. It checks the protected legacy creation redirect, one Requests form,
field validation, failed submission and retry, the new request detail destination,
closing a request, board filters, legacy request cards and message links. It also
checks the keyboard skip link, focus on a linked card, query-only focus retention
and horizontal overflow at 1280, 390 and 320 pixels.

```sh
PLAYWRIGHT_MODULE=/tmp/dormshare-browser/node_modules/playwright/index.mjs node front-end/test/browser/requests-flow.mjs
```

Set `BROWSER_EXECUTABLE` to an installed Chrome executable if needed. The script
does not connect to a database or send email.
