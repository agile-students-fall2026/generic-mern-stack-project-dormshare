# Optional mobile browser regression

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

Install Playwright outside the project if it is not already available:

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
