# Desktop experience verification

The desktop release follows [the design requirements](../design/desktop-experience.md).
It preserves public browsing, server authorization and mobile workflows.

## What changed

- Sticky desktop navigation keeps destinations visible. Scroll offsets keep headings and fragment targets below the header.
- The welcome page has a working search, a clear account entry and a short explanation of the exchange.
- The catalog shows three columns on laptop screens and four on wider screens. Search, categories and sorting share URL state.
- Item details place rental controls beside the photo and description. The larger calendar is available through a disclosure.
- Desktop messaging shows the conversation list and selected thread together. The list and message history scroll independently while the composer stays within reach.
- Activity dashboards use structured desktop rows and a separate saved-items column when space allows. Forms and reading pages remain constrained.

## Automated checks

The main suite runs the real React app and Express fixture API. Fixtures include
14 listings, 12 conversations, 12 item requests, long names and a long message
history. No shared database, email delivery or live provider is used. Unexpected
external requests fail the check.

| Coverage | Viewports |
| --- | --- |
| Laptop | 1280×720, 1366×768 |
| Desktop | 1440×900, 1920×1080, 2560×1440 |
| Narrow reflow | 640×360, 720×450 |
| Mobile | 390×844, 320×720 |

The local Chromium run passed 162 layout measurements with no document overflow
or clipped controls. Behavior checks passed for welcome search by Enter and
mouse, blank search, card navigation, native keyboard focus, sticky-header
offsets, invalid form focus, split inbox selection, message scrolling and send,
dialog dismissal and readable form widths. No React runtime errors occurred.

Focused marketplace and messaging checks also passed. They cover URL sorting,
filters, error retry, empty results, date estimates, authentication gates, browser
history, responsive chat drafts and stale sidebar responses. Frontend unit tests,
lint and production build are required alongside these browser checks.

Independent reviews found that a long draft reference plus a failed send could
clip controls in the fixed desktop chat panel. The header and footer now have
scroll fallbacks. A regression at 1280×720 checks long names and titles, a pending
offer, a retained reference, a failed send and keyboard access to the input, send
button and report link.

CI runs the main desktop suite in Chromium and Firefox on Linux. Install a browser
and run it from the repository root:

```sh
npx --prefix front-end playwright install chromium
npm --prefix front-end run test:desktop
```

For Firefox, install `firefox` and set `DESKTOP_BROWSER=firefox`. Screenshot and
metrics output are optional. Commands and variables are in the
[browser guide](../../front-end/test/browser/README.md).

## Visual evidence and limits

The [repository screenshots](../screenshots/) show the real app with synthetic
records. Missing photos intentionally use the normal placeholder. Screenshots do
not imply a connected production database.

The local host ran Chromium. Firefox could not launch locally because of a
profile-folder error, so its validation runs in Linux CI. Physical Windows,
screen readers and true browser zoom were not tested. Narrow CSS viewports check
reflow only. Live Atlas, email and persistent photo storage checks remain part of
the separate hosting verification.
