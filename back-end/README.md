# DormShare backend

Express and Mongoose provide the persistent API for DormShare. Normal startup connects to MongoDB Atlas before opening HTTP. Local fixture tests inject isolated stores and do not use production data.

The application accepts valid email addresses from any domain and requires email verification. Marketplace reads are public. Private reads and actions require a valid JWT plus the relevant ownership or participant checks.

## Run locally

Use Node.js 22, matching `.nvmrc`, CI and Docker. From `back-end/`:

```sh
npm ci
cp -n .env.example .env
```

Configure your own Atlas SRV `MONGODB_URI`, including the application database name. Give the application database user the required read/write permissions and allow your development machine through Atlas network access. URI passwords with special characters must be percent-encoded.

Set separate random `JWT_SECRET` and `RECOVERY_SECRET` values of at least 32 UTF-8 bytes. Configure `BREVO_API_KEY`, `RECOVERY_FROM` and `RECOVERY_FROM_NAME` for verification and recovery email. Keep private settings outside Git.

```sh
npm run db:check
npm run dev
```

The default address is `http://127.0.0.1:3001`. Exported environment values take priority, followed by `back-end/.env.local`, then `back-end/.env`. Blank exported values also take precedence. The loader does not automatically read `.env.production` or `.env.production.local`.

Startup initializes models and shared counters, then opens HTTP. It never seeds or clears application records. Shutdown drains HTTP requests with a deadline and closes the database connection. A disconnected database returns safe 503 API responses.

## Configuration

| Setting | Purpose |
| --- | --- |
| `MONGODB_URI` | Atlas SRV URI with an explicit application database |
| `JWT_SECRET` | Private session signing secret |
| `RECOVERY_SECRET` | Separate private verification and recovery digest secret |
| `BREVO_API_KEY` | Server-only email provider credential |
| `RECOVERY_FROM`, `RECOVERY_FROM_NAME` | Verified sender identity |
| `DEMO_LOGIN_ENABLED` | Explicitly false in production; optional local fixture access |
| `HOST`, `PORT` | Bind address and port; local defaults are 127.0.0.1 and 3001 |
| `TRUST_PROXY` | Exact trusted reverse proxy count; disabled by default |
| `PHOTO_STORAGE` | Local disk for development or `cloudinary` for free Render hosting |
| `UPLOADS_DIR` | Local photo directory when disk storage is used |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Server-only persistent photo storage settings |
| `TEST_MONGODB_URI` | Separate database for explicit Atlas integration checks |

The [production example](.env.production.example) contains blank placeholders. The [hosting guide](../docs/deployment/free-hosting.md) explains the Render setup.

## Production preflight

```sh
npm run config:check:production
```

This prints fixed check names and OK/INVALID statuses. It checks configuration without connecting to Atlas, issuing tokens, sending mail or changing data. It requires production mode, disabled demo access, an explicit non-test application database, valid separate signing secrets, email settings and a valid port. Render also requires Cloudinary photo storage.

Passing preflight validates format. Follow it with connection, health and real workflow checks. Production rejects demo sign-in and demo tokens even if a local demo flag is accidentally enabled.

## API structure

All routes use `/api`. See the route modules for current schemas and error responses.

| Area | Routes | Access |
| --- | --- | --- |
| Health | `/health` | Public readiness check |
| Account | `/auth/*`, `/users/me` | Public admission flows; authenticated profile operations |
| Marketplace | `/listings`, `/listings/:id`, availability | Public published-item reads |
| Owner listings | `/listings/mine`, listing writes, photos and availability writes | Authenticated owner |
| Bookings | `/bookings/*`, `/handoff/*` | Authorized rental participants |
| Conversations | `/conversations/*` | Authorized conversation participants |
| Requests | `/item-requests/*`, `/requests-board` | Authenticated members; requester owns close actions |
| Legacy quick requests | `/quick-borrow` | Authenticated compatibility API |
| Reputation and reviews | Public reputation reads; booking review operations | Public profiles; authorized participants write reviews |
| Dashboards and notifications | `/owner/*`, renter dashboard and notification operations | Current authenticated user |
| Reports and rules | `/reports`, `/community-rules` | Reports require sign-in; rules are public |

The privacy-scoped `/mock-data` bootstrap supports remaining shared client readers. Anonymous callers receive public users and published listings with empty private arrays. Signed-in callers receive only permitted private data and references. It is not a production mock-data fallback.

### Permanent listing deletion

`DELETE /api/listings/:id` permanently removes a draft, paused or published listing owned by the signed-in user.

| Status | Meaning |
| --- | --- |
| `204` | Listing removed, with no response body |
| `401` | No valid session |
| `403` | The listing belongs to another owner |
| `404` | Missing listing or invalid identifier |
| `409` | A requested, confirmed, active or extension-requested rental must be resolved first |

Deletion shares the listing transaction lock with rental creation and offer acceptance. Completed, declined and cancelled rentals do not block deletion. Bookings, reviews and conversations remain. Terminal booking history keeps a small listing title and deleted marker without recreating the removed catalog item or exposing its description and photos. Saved references are removed where practical. Managed-photo cleanup runs after successful deletion, and a cleanup failure does not turn a committed deletion into an API failure.

The client creates new community requests through `/item-requests`. Quick Borrow creation has been consolidated into that UI. Existing quick records, filters and message references remain supported. The board hides expired quick requests; stored history is preserved.

## Data and workflow rules

Chat offers may carry an explicit `sourceRequestId` for a pending rental request
in the same listing conversation. Acceptance validates the participants and
source again, then confirms that request in the listing transaction. It keeps
the original terms and message. Independent offers keep their separate booking
behavior. Lending returns a derived `displayStatus` for consistent overdue
filtering and display. Stored workflow status stays unchanged.

The owner can complete a return while an extension is pending. The same update
closes that extension without changing agreed dates or price, and late answers
are rejected.

The application shares one injected database connection and model registry. Counter-backed public IDs advance atomically. Features do not open separate connections or allocate IDs from document counts.

Booking, offer, extension, pickup, return and review operations validate the actor and current state. Transactional operations share their database session. User-supplied owner IDs or participant IDs do not replace authenticated identity.

Account credentials are hashed on the server. Verification and recovery codes have expiry, attempt limits and private delivery handling. Password reset revokes older sessions through account versioning. The production API never returns usable verification or recovery codes.

Reports support written descriptions and subject references. They are recorded for the authenticated reporter, but this portfolio app has no active moderation service or promised review or response. Existing stored report statuses remain compatible; they do not imply an operating moderation queue. The current UI does not upload evidence attachments. See [the database contract](../docs/design/197-database-contract.md) for the original domain design and the route modules for current behavior.

## Security and resource controls

Login and signup admission runs before expensive lookup, hash work or account creation. Password work is asynchronous and limited to four active jobs. Authenticated mutations share user, IP and global budgets. Rejected traffic receives 429 and Retry-After before mutation handlers run. Admission metadata has a fixed capacity.

Photo uploads have a 5 MB file limit, a 24 MP decode limit and two active upload slots. Image decoding and WebP re-encoding remove embedded metadata. Upload ownership is checked before storage access. A disconnected client does not release processing capacity early. Storage cleanup accepts only the application's exact generated photo paths.

Responses disable Express branding and set content-type, framing and referrer protections. API responses use no-store, including error responses. Browser clients receive fixed safe provider/database errors rather than credentials or raw upstream responses.

These budgets are per process for the current single-instance deployment. Multiple replicas would need shared admission state. Large datasets also need pagination beyond the current list contracts. See the [security and workflow audit](../docs/testing/quality-audit.md) for tested boundaries and limits.

## Tests and dependency checks

```sh
npm test
npm run test:coverage
npm audit
```

Normal tests use synthetic accounts, local HTTP servers, private test keys and fake email/storage adapters. They do not access Atlas or send live email. Coverage includes startup, routes, database helpers, models, middleware and security admission services.

The development-only `glob` 15.0.14 and `minimatch` overrides select patched versions while current Mocha and c8 releases still declare older major ranges. The full test and coverage commands are verified against that resolved tree. Reassess the overrides when upstream tools update their dependency ranges. The runtime Mongoose minimum is 9.13.5. Both patches support the Node.js 22 runtime.

### Explicit Atlas verification

```sh
npm run test:atlas
```

This requires `TEST_MONGODB_URI` with database name `dormshare_test` or `dormshare_test_<suffix>`. The suite refuses missing settings and non-test database names. It uses random collections and removes only its own test collections. Use the isolated database described in the existing integration tests, never the production database.

## Explicit demo seeding (#199)

Inspect the synthetic fixture pack without connecting to Atlas:

```sh
npm run db:seed -- --dry-run
```

To populate a development database you control, stop backend traffic, confirm the target URI and use both acknowledgments:

```sh
npm run db:seed -- --apply --backend-stopped
```

The script validates records and models before writing. It has no reset, delete, force or credential-import option. Normal startup does not import it. Do not seed production to create tests or screenshots. See the [seed design](../docs/design/199-repeatable-seeds.md) for ownership and rerun rules.

## Implementation history

The original course backend notes are preserved in [the earlier version](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/blob/d5f2631a82a38f1bf23102b8094ff7f8b3ddb9ee/back-end/README.md). They describe intermediate sprint states and are not the current runtime guide.
