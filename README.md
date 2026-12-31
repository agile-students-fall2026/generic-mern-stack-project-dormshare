# DormShare

**Borrow what you need. Share what you have.**

[Explore DormShare](https://dormshare-gsqz.onrender.com) · [Architecture](#how-it-works) · [Run locally](#run-locally) · [Project history](docs/project-history.md)

> Live on Render Free. The first visit after inactivity can take a little longer. [Launch verification](docs/testing/live-release.md).

DormShare is a full-stack marketplace for borrowing and renting everyday items. Browse without an account, check availability and compare listings. Sign in with a verified email address to list an item, request a rental or talk to another member.

The project started as a **group project for an NYU software engineering course**. After the course ended, it was adapted for portfolio use with open registration, guest browsing, a workflow audit and a new free hosting setup. The original group work and later changes remain attributable in the Git history.

## A look inside

Screenshots show the real React application running against isolated synthetic data. No private accounts, conversations or production data are included. The sample cards use curated reference images that match each item. Cards identify reference photos, and item details link to their sources. See [image credits](docs/media-credits.md).

![Public marketplace with search, categories and guest action prompts](docs/screenshots/marketplace-desktop.png)

| Listing details | Mobile marketplace |
| --- | --- |
| ![Listing details, availability and sign-in prompt](docs/screenshots/listing-desktop.png) | ![Marketplace at a mobile viewport](docs/screenshots/marketplace-mobile.png) |

More views: [welcome](docs/screenshots/welcome-desktop.png), [booking summary](docs/screenshots/booking-summary-desktop.png) and [chat offers](docs/screenshots/conversation-offer-desktop.png).

The desktop layout uses a wider catalog, visible search and sorting, a rental panel beside item details, and a conversation list beside the selected chat. Navigation stays available while scrolling. Reading pages and forms keep a comfortable width. The same workflows adapt to smaller screens. See [listing management](docs/screenshots/my-listings-desktop.png) and [item requests](docs/screenshots/requests-desktop.png) for more desktop views.

## What you can do

- **Discover items:** Search and filter public listings, inspect details and check date availability.
- **Share your belongings:** Create a draft, upload a photo, publish or pause a listing, and permanently delete it when no unresolved rentals remain.
- **Arrange a rental:** Send a request or offer, agree on terms in chat and follow the booking in a dashboard.
- **Track the exchange:** Record pickup, return and extension decisions with participant checks.
- **Build trust:** View public reputation profiles and leave a review after a completed exchange.
- **Find something specific:** Post one clear request for an item you cannot find in the marketplace, review replies and close it when resolved.

Browsing is public. Actions that contact or affect another member require authentication. Registration accepts valid email addresses from any domain and still requires email verification. Participants arrange any payment directly; the application does not process payments. Listing deletion preserves rental, review and conversation history. Requested, confirmed, active and extension-requested rentals must be resolved before deletion.

## How it works

```mermaid
flowchart LR
    Visitor[Guest or signed-in visitor] --> App[React + React Router]
    App -->|Same-origin API| API[Express + JWT authorization]
    API --> DB[(MongoDB Atlas)]
    API --> Photos[Cloudinary photo storage]
    API --> Mail[Brevo verification and recovery email]
    App -->|Validated photo redirect| Photos
    subgraph Render[One Render Docker web service]
      App
      API
    end
```

The production Docker image builds the Vite frontend and serves it through Express. Keeping the application and API on one origin simplifies deployment and direct navigation. MongoDB stores accounts, listings, conversations, bookings and workflow records. Cloudinary keeps uploaded photos outside Render's temporary filesystem.

**Stack:** React, React Router, Vite, Tailwind CSS, Node.js, Express, Mongoose, MongoDB Atlas, JWT through `jose`, Sharp, Cloudinary, Brevo, Docker and GitHub Actions.

## Engineering decisions

- **Authorization belongs on the server.** JWT identity and ownership checks protect private reads and mutations, even when a caller skips the UI.
- **Rental state has explicit rules.** Booking changes, offers, handoffs and reviews validate the participant and the current workflow state.
- **Account verification stays private.** Codes have expiry and attempt limits. Recovery permissions are short lived, and resetting a password revokes older sessions.
- **Uploads are treated as untrusted input.** Photos have a size limit, are decoded and re-encoded as WebP, and lose embedded metadata. Stable image paths keep listing and chat references compatible across storage changes.
- **Errors preserve useful work.** Forms retain input on failed requests, shared caches update only after successful writes, and outdated responses are ignored.
- **Workflows keep their context.** Rental dates survive sign-in and review detours. Counter offers confirm their source request, chat text survives app navigation, and listing edits require an explicit discard decision before being replaced.
- **Recovery is part of the interface.** Unexpected render failures show reload and marketplace actions. Calendar transitions preserve keyboard focus, and browser tabs use useful titles without private details.
- **Tests use isolated fixtures.** Normal checks run without production credentials, live email or a shared database. Atlas integration checks require an explicitly separate test database.

## Run locally

Use the Node.js version in [.nvmrc](.nvmrc), currently Node.js 22, and npm.

```bash
git clone https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare.git dormshare
cd dormshare
npm --prefix back-end ci
npm --prefix front-end ci
cp back-end/.env.example back-end/.env
```

Set your own `MONGODB_URI`, `JWT_SECRET`, `RECOVERY_SECRET` and email settings in `back-end/.env`. Both signing secrets must be private random values of at least 32 bytes. Brevo is used for signup verification and password recovery. Keep this file out of version control.

Start the backend and frontend in separate terminals:

```bash
npm --prefix back-end run dev
```

```bash
npm --prefix front-end run dev
```

Open the Vite URL shown in the terminal. Vite forwards `/api` requests to Express on port 3001. Check the backend at [http://127.0.0.1:3001/api/health](http://127.0.0.1:3001/api/health).

Local photo uploads use disk storage by default. For production, use the private configuration described in the [hosting guide](docs/deployment/free-hosting.md). Startup never seeds the database. The optional seed command is documented in the [backend guide](back-end/README.md#explicit-demo-seeding-199); inspect its preview and use only a database you control.

To serve the production frontend through Express locally:

```bash
npm --prefix front-end run build
npm --prefix back-end start
```

Then open [http://127.0.0.1:3001](http://127.0.0.1:3001).

## Quality checks

```bash
npm --prefix back-end run test:coverage
npm --prefix front-end test
npm --prefix front-end run lint
npm --prefix front-end run build
npx --prefix front-end playwright install chromium
npm --prefix front-end run test:desktop
npm --prefix front-end run test:reference-photos
npm --prefix front-end run test:reports
npm --prefix front-end run test:marketplace
node --test deploy/test/*.test.cjs
```

[GitHub Actions](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/workflows/ci.yml) runs backend tests, frontend lint and tests, a production build, Chromium and Firefox browser checks, deployment script checks and a Docker image build. When enabled, the [Render workflow](.github/workflows/render-deploy.yml) queues the exact `master` commit after successful CI. It uses a service-specific deploy hook and an explicit enable flag. A queued request is checked separately in Render before a release is reported live.

The test suite covers public access, protected actions, account verification, recovery, ownership, listing persistence, availability, booking state changes, offers, handoffs, messaging, notifications, reviews and photo storage failures. CI also checks dependency advisories and runs a pinned, redacted scan of committed history. The [final portfolio readiness audit](docs/testing/final-portfolio-readiness.md) records the latest findings and verification limits. The [quality and security audit](docs/testing/quality-audit.md), [desktop report](docs/testing/desktop-experience.md), [polish report](docs/testing/final-release-polish.md) and [independent usability audit](docs/testing/final-usability-audit.md) record tested workflows and verification limits. See the [frontend guide](front-end/README.md) for additional browser checks, and the [backend guide](back-end/README.md) for isolated Atlas checks.

## Explore the repository

| Path | Purpose |
| --- | --- |
| [`front-end/`](front-end/) | React pages, shared UI, API services and browser checks |
| [`back-end/`](back-end/) | Express routes, authorization, domain services, Mongoose models and tests |
| [`shared/`](shared/) | Validation rules and options shared by both applications |
| [`render.yaml`](render.yaml) | Reproducible free Render service configuration |
| [`Dockerfile`](Dockerfile) | Frontend build and production application image |
| [`docs/`](docs/) | Architecture, deployment, testing and historical course evidence |
| [`UX-DESIGN.md`](UX-DESIGN.md) | Original product design and interaction planning |

## Hosting and scope

The portfolio setup uses one free Render web service, MongoDB Atlas, Cloudinary and Brevo. A free Render instance sleeps during inactivity, so the first request can be slow. Uploaded photos remain in Cloudinary across service restarts. The [hosting guide](docs/deployment/free-hosting.md) covers configuration and verification.

DormShare is a portfolio application. Reports are recorded for their signed-in author, but there is no active moderation service or promised review or response. It does not handle payment settlement or provide a commercial dispute resolution service. The original course deployment was retired; its dated evidence remains in the [project history](docs/project-history.md).

## Development and attribution

Changes use feature branches, automated checks and independent agent review before merge. Current working practices are in [CONTRIBUTING.md](CONTRIBUTING.md), and the portfolio release scope is in the [release plan](docs/design/portfolio-release.md).

This repository preserves its class group origins. Later portfolio work extends that foundation and does not imply sole authorship of the original application. See [LICENSE.md](LICENSE.md) for the repository's license terms.
