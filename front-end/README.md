# DormShare Front-End

React front-end for DormShare, built with [Vite](https://vite.dev/). The production application uses the Express API and persistent MongoDB data. Fixture servers support isolated tests.

## Prerequisites

- Node.js 22 LTS, matching `.nvmrc`, CI and Docker (check with `node -v`)
- npm

## Setup and run

```bash
cd front-end
npm ci
npm run dev
```

Open the URL Vite prints, usually <http://localhost:5173>. Follow the
[root setup guide](../README.md#run-locally) to configure and start Express too.

## Public browsing and account gates

Marketplace search, filters, listing details and public reputation pages are available without signing in. Public pages fetch the data they need without waiting for private bootstrap data. Search state is kept in the URL. Actions that affect another member require sign-in and preserve a safe internal return destination through account setup.

## Owner listings

Run Express alongside Vite using the [root setup instructions](../README.md#run-locally).
My Listings loads from `GET /api/listings/mine`. The shared listing service uses
POST to create drafts, PUT to edit details, and PATCH to publish or pause items.
The `/listings/new` page opens the same form. Delete opens an accessible confirmation naming the item. Successful `DELETE /api/listings/:id` removes it permanently and evicts it from the client cache. Requested, confirmed, active and extension-requested rentals block deletion with a clear message. Rental, review and conversation history remains available. Cancel and failed deletion preserve unsaved work.

The page shows loading and retry states. Failed writes keep form values and the
previous listing status. Controls are disabled while saving to prevent duplicate
requests. Successful responses update the shared client cache so existing Browse
and booking readers see the changes. Listing images use the supplied HTTPS URL
or local listing asset, with the local placeholder for missing or failed photos.
The production backend persists successful writes in MongoDB. Fixture tests use isolated in-memory stores.
Reloading My Listings replaces the current owner's cached records with the full
API response, including an empty response, while preserving other owners' items.

`npm test` includes listing integration tests against a local Express server.
Install dependencies in both `front-end` and `back-end` before running them.

### Shared API cache pattern

For features whose existing readers still use the shared client cache:

- Use `cacheListing(record)` after a successful write or for each record in a
  filtered API result. A filtered result should not remove unreturned records.
- Use `cacheOwnerListings(records)` for the full `/listings/mine` response. It
  replaces the current owner's records, including an empty result, and preserves
  unrelated owners' items.
- Update the cache only for a successful, current request. Failed or superseded
  requests must leave it unchanged. Both helpers clone records to protect the cache.

Follow the same pattern as other feature APIs replace their local data operations.

## JWT sessions

The signed-in bearer is kept in localStorage. A refresh validates it
through `/api/users/me` before account identity or private data is shown.
Passwords, profile copies and recovery permissions are not stored with it.
The session survives closing the browser until its three-day expiry or sign-out.
Tabs follow changes to the shared session. The backend enforces JWT expiry and
password-reset revocation. There are no refresh tokens. If browser storage is
unavailable, sign-in works in memory for that page.

Rejected sessions clear the token and account caches. Connection failures keep
the token and offer **Try again** or **Continue signed out**. Public login,
signup, verification and recovery remain reachable. Anonymous visitors can
browse listings; saving requires sign-in.

`npm test` covers storage, restoration, rejection and overlapping requests.
The optional browser regression uses synthetic fixture accounts and a local
backend. It sends no email and does not access the application database.
Playwright is pinned as a development dependency. Install the desired browser,
then run from `front-end`:

```bash
npx playwright install chromium
node test/browser/session-restoration.mjs
```

Use `PLAYWRIGHT_MODULE` for a separate SDK or
`BROWSER_EXECUTABLE=/absolute/path/to/browser` to select a compatible executable.
The browser checks cover reload, expiry, revocation, retry, recovery navigation,
anonymous access, pending save/unsave across page navigation, and delayed
saved-item responses after switching accounts. Use `SESSION_SCENARIO='pending save'`
to run a matching scenario on its own.

## Signup verification emails (#239)

Create an account with a valid email address. Enter the six-digit code from the email
within 15 minutes, then sign in. Five incorrect attempts exhaust that code.
The verification page supports resend after a 60-second cooldown. If the initial
email fails, your account remains created and you can retry with resend.
Returning members can choose **Verify your email** on the sign-in page.

Reload preserves only pending email and public delivery/cooldown state. Codes
are never shown on screen or stored in the browser. The backend owns expiry,
attempt limits and verification. Password recovery keeps its separate eight-digit
code flow.

An optional browser check uses real isolated Atlas collections and a synthetic
Brevo adapter. Set `TEST_MONGODB_URI` privately to the dedicated test database,
then run from `front-end`:

```bash
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node test/browser/email-verification.mjs
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs BROWSER=webkit node test/browser/email-verification.mjs
```

It covers signup, reload, resend, old-code rejection, verification, sign-in,
returning members and delivery-failure retry. It sends no live email and cleans
up only its random test collections.

## Password recovery

Choose **Forgot password?** on the sign-in page. Request a code using the
registered email, then enter that email and the eight-digit emailed code.
After verification, enter **New password** and **Confirm new password**.
Return to normal sign-in after a successful reset.

The code expires after 15 minutes. Five wrong attempts exhaust it. The password
step expires five minutes after verification. Request a new code if either
step expires or the page reloads. The app keeps recovery secrets only in memory.

Recovery requires the backend's [Brevo configuration](../back-end/README.md#configuration).
It works with a local app and needs no deployed reset URL. Request and code
pages are public and do not depend on shared mock-data loading.
See the [recovery test guide](../docs/testing/139-account-recovery.md) for
repeatable checks with synthetic data and no inbox.

## Scripts

| Command           | What it does                            |
| ----------------- | --------------------------------------- |
| `npm run dev`     | Start the dev server with hot reloading |
| `npm run build`   | Create a production build in `dist/`    |
| `npm run preview` | Serve the production build locally      |
| `npm run lint`    | Check the code with ESLint              |
| `npm test`        | Run unit and fixture integration tests |
| `npm run test:desktop` | Check layouts and interactions with local fixtures |
| `npm run test:polish` | Check titles, calendar focus, sign-in errors and render recovery |
| `npm run test:marketplace` | Run four focused marketplace browser checks against the built frontend |
| `npm run test:reports` | Check honest report expectations, legacy receipts and retry with local fixtures |
| `npm run test:reference-photos` | Check curated image loading, labels, credits and owner replacement |
| `npm run screenshots:marketplace` | Refresh the three portfolio marketplace screenshots using isolated synthetic data |
| `npm run test:usability` | Check complete guest, listing, chat and rental journeys after a build |

CI runs desktop browser checks in Chromium and Firefox. See the
[browser guide](test/browser/README.md) for setup, optional suites and limits.

## Structure

```text
front-end/
├── public/          
├── src/
│   ├── components/  # reusable UI pieces
│   ├── pages/       # one component per screen
│   ├── assets/      # images and other files
│   ├── App.jsx      # root component
│   ├── main.jsx     # entry point
│   └── index.css    # global styles and Tailwind theme
├── index.html
├── package.json
├── vite.config.js
└── README.md
```

## Owner dashboard

The owner dashboard uses `GET /api/owner/dashboard` through the shared API helper.
Search and status filters are sent to the backend. Summary totals cover all of
the owner's rentals and stay unchanged by filters. Active rentals include items
awaiting an extension decision. Recorded income includes completed rentals only.

The page shows loading and retry states. It preserves selected filters on errors
and ignores older responses after filters change. The last loaded summary stays
visible while results refresh, and stale rental rows are hidden.

Dashboard integration tests run against a local Express server, so install both
frontend and backend dependencies before running `npm test`.

## Consolidated Requests

Browse is for items that are already listed. Requests is one flow for asking the community for something unavailable. Create a request, open its detail page, review replies and close it when resolved. The old `/quick-borrow` URL redirects to authenticated request creation. Existing quick request records and chat references remain readable; the legacy API is retained for compatibility.

Reports accept written evidence. This portfolio app records reports but has no active moderation service or promised review or response. Old report statuses remain readable without promising a moderator. The UI does not claim to upload evidence files. Listing photos use the separate validated upload flow.

See the [quality audit](../docs/testing/quality-audit.md) for signed-in browser coverage, keyboard checks and reproducible commands.

The focused marketplace command needs a production build first. From the repository root:

```sh
npm --prefix front-end run build
npm --prefix front-end run test:marketplace
npm --prefix front-end run test:reports
```

From `front-end`, use `npm run test:marketplace` or `npm run test:reports`. The marketplace script resolves Playwright from this package. Its `PLAYWRIGHT_MODULE` and `PLAYWRIGHT_EXECUTABLE` overrides remain available. Other browser checks use `DESKTOP_BROWSER` and `BROWSER_EXECUTABLE` where documented in the browser guide.
