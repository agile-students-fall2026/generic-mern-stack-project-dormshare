# DormShare

**Need it? Rent it. Have it? Earn from it.**

DormShare is a peer-to-peer marketplace built for the NYU student community. It allows verified students to lend, borrow, and rent everyday items from one another, making it easier to access things that are only needed temporarily while helping students make better use of items they already own.

## Product Vision

For NYU students who occasionally need access to items they do not own, DormShare provides a trusted campus marketplace where students can discover, borrow, lend, and rent items from other members of the university community.

Unlike general-purpose online marketplaces, DormShare is designed around temporary access rather than permanent ownership. It combines a verified student community with rental-specific features such as agreed booking terms, communication between participants, pickup and return records, and reputation profiles.

Our goal is to make borrowing within the NYU community safer, simpler, and more convenient while reducing unnecessary purchases and allowing students to earn from belongings they are not currently using.

## Project History

DormShare began as the team's proposal for helping NYU students access everyday items temporarily instead of buying something they only need for a short time. The team is shaping that idea into a verified campus marketplace. Sprint 0 defined the user flows, produced the prototype, and established shared development practices.

## The Problem

Students frequently need items for a short period of time: tools, electronics, household equipment, event supplies, sports equipment, and other everyday products. Buying these items can be expensive and wasteful when they may only be needed once or for a few days.

At the same time, many students already own these items and leave them unused for long periods.

Existing marketplaces are primarily designed for buying and selling and do not provide a structured experience for temporary rentals between students.

## Our Solution

DormShare creates a student-focused sharing marketplace where members of the NYU community can:

- list items they are willing to lend or rent
- search for available items
- view item details and availability
- communicate privately with other students
- make and respond to rental requests and offers
- confirm shared rental terms
- record item pickup and return
- request rental extensions when necessary
- maintain rental histories and dashboards
- review other participants after completed exchanges
- build reputation within the community
- report problematic listings or exchanges

DormShare also explores alternative ways of finding items through **Item Requests**, where students can ask the community for something that is not currently listed, and **Quick Borrow**, designed for short-term access to lower-value everyday items.

Payments, where applicable, are arranged between participants rather than processed directly by DormShare.

## Core User Journey

A typical DormShare rental follows this flow:

1. A verified NYU student browses or searches for an item.
2. The student views the listing and submits a rental request or offer.
3. The renter and owner communicate and agree on the rental terms.
4. Both participants can view a shared booking summary.
5. The participants complete and record the item handoff.
6. The rental remains visible in their dashboards while active.
7. The item is returned and the return is recorded.
8. Both participants can review one another and contribute to their reputation profiles.

## Team

DormShare is being developed by:

- [Hassan Raza](https://github.com/hassanraza04) — `hassanraza04`
- [Muhammad Sheharyar Ullah Khan](https://github.com/SherryKhanW) — `SherryKhanW`
- [Omer Hayat](https://github.com/OmerNYU) — `OmerNYU`
- [Samuel Evan](https://github.com/Samuel-Evan-s) — `Samuel-Evan-s`
- [Aayan Ebrahim](https://github.com/aayan801) — `aayan801`
- [Yutong Tang](https://github.com/yutong-tang) — `yutong-tang`

All team members participate as developers. Product Owner and Scrum Master responsibilities rotate between team members across sprints.

## Project Status

Sprint 1 implemented frontend workflows with mock data. Sprint 2 added Express
API routes and connected the frontend to the backend. Sprint 3 added MongoDB Atlas
persistence and JWT authorization, building on the
[database and API contract](docs/design/197-database-contract.md).

Sprint 4 has a live Docker deployment with CI/CD. Final live verification and
grading evidence remain in progress; see [deployment status](#sprint-4-deployment).

## UX Design

The application's user experience documentation, including the app map, wireframes, screen descriptions, and prototype information, is available in:

[UX-DESIGN.md](./UX-DESIGN.md)

## Contributing

Development practices, team norms, local setup instructions, Git workflow, and contribution requirements are documented in:

[CONTRIBUTING.md](./CONTRIBUTING.md)

All development work follows a feature-branch workflow. Changes are developed on separate branches, reviewed through pull requests, and merged into `master` after review.

## Technology Stack

The project is a full-stack JavaScript web application using:

- **React** for the front end
- **Express.js** for the back end
- **MongoDB Atlas** for persistent application data
- **Mongoose** for database integration
- **JSON Web Tokens (JWT)** for application authentication where required

Additional development and deployment tooling will be documented as the project progresses.

## Sprint 4 deployment

The original DigitalOcean Droplet has been destroyed. The old
`dormshare.duckdns.org` address is no longer the active deployment. A free Render
and Cloudinary replacement is prepared; see the
[new hosting setup](docs/deployment/free-hosting.md). Its live URL will be recorded
after deployment is verified. The following records preserve the Sprint 4 evidence.

Recorded release `eaf9565726580dc92df23f55832cb25071e2c251` passed
[CI](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49689701410)
and [automatic deployment](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/runs/49689821377).
The dated release and follow-up checks are recorded in the runbook. The deployed Docker image is pinned by immutable digest;
public HTTPS health, frontend and `/inbox` checks passed.

The [production runbook](docs/deployment/runbook.md) records startup, deployment,
rollback, and the Docker/CI/CD extra-credit evidence with remaining verification
items. It links Aayan's CI/HTTPS renewal evidence and the closed #270 live-container inspection. The merged
[authentication](docs/deployment/267-live-auth-evidence.md) and
[restart/redeployment persistence](docs/deployment/268-live-persistence-evidence.md)
evidence has been reviewed and #267/#268 are closed. Atlas's manual-removal and fresh
connection checks passed; final evidence review/closure remains tracked under [#266](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/issues/266).

For provisioning and firewall steps, see the [Droplet setup guide](docs/deployment/droplet-setup.md).

## Development Setup

Use Node.js 22 (LTS) or later with npm.

```bash
git clone https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare.git dormshare
cd dormshare
npm --prefix back-end install
npm --prefix front-end install
```

Add the team's private Atlas `MONGODB_URI` (including the application database
name) to `back-end/.env`. Normal backend startup waits for Atlas before opening
HTTP. All app data lives in MongoDB; load the shared sample data with the explicit
seed script described in the backend README (`npm run db:seed`).
For a new setup, copy `back-end/.env.example` to `back-end/.env` first; preserve
existing settings. Keep all credentials out of version control.
[Backend setup and isolated Atlas checks](./back-end/README.md)

### Run the development servers

From the repository root, start Express in one terminal:

```bash
npm --prefix back-end run dev
```

From the repository root, start Vite in a second terminal:

```bash
npm --prefix front-end run dev
```

Open the URL printed by Vite. Vite forwards `/api` requests to Express, so the frontend needs no API key of its own. Check that Express is running with the [backend health check](http://127.0.0.1:3001/api/health).

Frontend services call the backend through `api()` in `front-end/src/services/api.js`:

```js
import { api } from './api.js'

export const getMyListings = () => api('/listings/mine')
export const createListing = (details) => api('/listings', { method: 'POST', body: details })
```

`api()` returns the parsed JSON. Failed requests throw an `ApiError` with the route's `error` message, the HTTP `status`, and any per-field `errors`.

### Serve the frontend build with Express

From the repository root:

```bash
npm --prefix front-end run build
npm --prefix back-end start
```

If Express is already running, build the frontend and open the [local app](http://127.0.0.1:3001). Express serves the listing placeholder at `/listing-images/placeholder.png` and supports direct links such as `/browse`.

### Run checks

```bash
npm --prefix back-end run test:coverage
npm --prefix front-end test
npm --prefix front-end run lint
```

GitHub Actions runs the same checks on every branch push and pull request
([CI workflow](.github/workflows/ci.yml), [runs](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/actions/workflows/ci.yml)):
backend tests, frontend lint, tests and build, and a Docker image build. Installs use
`npm ci` with the committed lockfiles, so a lockfile out of sync with `package.json`
fails the run. The final "CI result" job is the one pass/fail for a commit.

The backend coverage report includes `app.js`, `startServer.js`, routes, database
helpers and models. Fixture tests do not contact Atlas; see the backend guide for
the explicit `test:atlas` command and its isolated test database requirement.

## Repository Structure

```text
dormshare/
├── front-end/       # React front-end application
├── back-end/        # Express back-end application
├── ux-design/       # App map, wireframes, and UX design assets
├── README.md
├── CONTRIBUTING.md
└── UX-DESIGN.md
```

The repository also contains course and instructor automation files. These should not be modified unless specifically required.

## License

This project is distributed under the terms contained in [LICENSE.md](./LICENSE.md).
