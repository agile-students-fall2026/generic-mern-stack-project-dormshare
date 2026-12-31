# Live portfolio release

Verified on December 31, 2026 at [dormshare-gsqz.onrender.com](https://dormshare-gsqz.onrender.com).

## Hosting

One free Render Docker service serves React and Express. It uses the existing
Atlas production database, Cloudinary photos and Brevo email. No database was
seeded or reset. The database account remains limited to the production database.
The owner approved Render's two documented outbound ranges instead of global IP
access. No paid disk, database or compute was added.

The initial live source was `b8b129b`, following the final usability release.
Render reported Live after a new Docker deployment. A second full deployment of
that revision also reached Live before the persistence checks below.

## Live checks

| Check | Result |
| --- | --- |
| HTTPS and health | `/api/health` returned 200 with `status: ok`. Public smoke checks passed on direct app routes. |
| Guest browsing | Marketplace, search, category filters, details, public reputation and date availability responded without a session. The live desktop UI showed 11 published listings. |
| Protected access | All 49 protected API cases rejected anonymous requests with 401. Controlled record IDs were used for mutation paths. |
| Input validation | Invalid signup addresses, invalid categories and repeated search parameters were rejected. |
| Registration and email | Two controlled Gmail aliases registered successfully. Real Brevo emails arrived, and both accounts verified through the live interface. |
| Sign-in and ownership | Both verified accounts signed in. Profile updates worked. A non-owner could not edit the test listing. |
| Rental lifecycle | Request, source-bound counter offer, acceptance, pickup, extension approval and return completed against Atlas. Repeated offer acceptance was rejected. |
| Handoff permissions | The owner could not perform the borrower's pickup step. |
| Messages and requests | Controlled messages and item-request responses saved. Only the requester could close the request. |
| Reviews and notifications | A completed exchange allowed a review, rejected a duplicate and showed public reputation without the account email. Read-all notification state saved. |
| Photo storage | An existing repository PNG fixture uploaded through the owner API. The app retained its stable image path and redirected to Cloudinary. |
| Redeploy persistence | The uploaded photo remained available, the paused listing retained its image, the booking remained completed and both existing session tokens still worked after a full Render redeploy. |
| Asset caching | Both built JS and CSS assets returned immutable cache headers. App HTML remained revalidatable. |
| Desktop interface | Public browse and details rendered at 1470 by 745 with no horizontal overflow. The guest rental action opened the sign-in gate with its return-context message. |

The controlled workflow script checked 38 API responses. All interactions were
between two new accounts owned by the operator. It left its clearly labeled
listing paused, item request closed, booking completed and test offer declined.
No messages were sent to existing members. Test history remains in those
accounts and is labeled as a deployment check, not a real exchange.

## Findings fixed during launch

The public smoke script still expected the old page title. It now accepts the
branded DormShare title and still rejects unrelated pages and maintenance HTML.
Its regression reads the actual frontend entry point.

Cloudinary accepted and stored the metadata-free WebP, but its default delivery
settings selected PNG for a generic HTTP client. Explicit `f_webp` returned WebP.
The application now includes that format in its delivery URL, with a redirect
regression test. Stable database image paths do not change. The format parameter
is documented by [Cloudinary](https://cloudinary.com/documentation/transformation_reference#f_format).

Render's public Git source was not connected to a Git provider, so its native
auto-deploy setting did not deploy later passing revisions. The new workflow can
queue exact checked commits through this service's hook. The owner approved and configured its
service-specific Actions secret and repository flag as described in the
[hosting guide](../deployment/free-hosting.md). Hook acceptance is not treated as
a successful live rollout.

## Automated verification and limits

After the photo delivery change, all 920 backend tests passed. The 12 focused
Cloudinary tests passed, including metadata removal, ownership, restart behavior
and provider failure handling. All 24 deployment tests passed, including hook
validation, trust gates, exact revision selection and secret redaction.
Independent review found no unresolved blockers after moving the final current
master check immediately before the hook request and separating eligible Render
releases from the retired Droplet deployment queue.

The earlier [desktop report](desktop-experience.md) and
[usability report](final-usability-audit.md) record broader Chromium and Firefox
fixture coverage. This live pass does not claim a fresh physical mobile,
screen-reader or Windows-device audit. The browser's viewport override did not
change its live viewport, so the desktop measurement above is the supported live
layout result.

Render Free can sleep when idle, so a first visit can be slow. The original
launch used placeholders for photos lost with the Droplet. A later portfolio
update adds [curated reference photos](../media-credits.md) for the 11 published
items, with source credits and clear illustrative labels. Original uploads were
not reconstructed. New owner uploads use Cloudinary and were verified across a
redeploy. The reference-photo plan preserves all listing data except the image
path and publishes the assets before changing those paths.
