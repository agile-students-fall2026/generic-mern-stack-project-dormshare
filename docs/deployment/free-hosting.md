# Render and Cloudinary hosting

The DigitalOcean Droplet has been destroyed. The previous runbook remains the
dated Sprint 4 evidence. This setup runs DormShare as one free Render web service,
with the existing MongoDB Atlas database and Brevo email delivery. Cloudinary
stores new photos outside Render's temporary filesystem.

## Resources and limits

`render.yaml` uses the existing Dockerfile to build React and run Express on the
same origin. Render supplies HTTPS and the `onrender.com` URL. The free service
sleeps after inactivity and has usage limits, so the first request can be slow.
There is no free persistent disk. Cloudinary's free plan has shared storage,
transformation and bandwidth quotas. Neither service is configured with paid
compute, a paid disk or a paid database by this migration.

Official references:

- https://render.com/docs/free
- https://render.com/docs/blueprint-spec
- https://render.com/docs/outbound-ip-addresses
- https://cloudinary.com/documentation/image_upload_api_reference
- https://cloudinary.com/documentation/billing_and_plans

## Setup

1. Connect the repository to the intended Render workspace. Create the Blueprint
   from `render.yaml` and inspect its plan: one web service, `plan: free`, no disks
   and no additional database. Do not accept an automatic paid upgrade.
2. Supply the existing production MongoDB URI, JWT/recovery secrets, Brevo API key
   and verified sender privately. Reuse the saved production environment file.
   Do not regenerate secrets or seed the database as part of migration.
3. Create or select a Cloudinary product environment. Set `CLOUDINARY_CLOUD_NAME`,
   `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` privately in Render. The API
   secret is backend-only. No unsigned upload preset is required.
4. Select `PHOTO_STORAGE=cloudinary`. The app refuses local photo storage on Render.
   `HOST=0.0.0.0`, `PORT=10000` and the other non-secret runtime settings are in
   the Blueprint. Check that `TRUST_PROXY=1` matches the actual proxy path before
   recording per-client authentication-rate-limit verification.
5. Add the selected Render service's documented outbound ranges to Atlas Network
   Access. Keep the database user restricted to the existing production database.
   Do not reopen global `0.0.0.0/0` access to make deployment easier.
6. Deploy and check `/api/health`, `/browse`, `/inbox` and the built JS/CSS. Confirm
   registered sign-in, session restoration, email and a controlled photo upload.
   Reload and redeploy, then verify that the photo remains available.
7. Once the service is verified, update README with the actual new URL. The old
   DuckDNS address cannot keep pointing to the destroyed Droplet. Use the Render
   URL unless a supported custom-domain configuration is deliberately set up.

Render deploys `master` after its linked GitHub checks pass. The old Droplet
workflow is guarded by `DROPLET_DEPLOY_ENABLED=true`, which is unset by default.
Keep it disabled. The old operator scripts remain for the historical course
evidence and are not part of Render deployment.

## Photo behavior

The server still accepts a JPEG, PNG or WebP upload of at most 5 MB from an
authenticated listing owner. It decodes, resizes and re-encodes the photo before
sending metadata-free WebP bytes to Cloudinary over HTTPS with backend-only
authentication. Failed uploads return a fixed safe error without changing the
listing image. Provider error bodies and credentials are never returned.

Each image has a random name in the `dormshare/listings` namespace. The database
keeps `/uploads/listings/<random>.webp`, so existing form previews, remove buttons
and sent reference cards continue to work. Render redirects only valid generated
photo paths to the configured Cloudinary cloud. It never redirects to a URL
supplied by the visitor. Replacement/removal deletes only assets in that managed
namespace. A failed cleanup is logged without rolling back an already-saved
listing; unused assets may then require later cleanup in Cloudinary.

Development still defaults to local upload storage. Existing Atlas records remain
unchanged. Files that lived only on the destroyed Droplet cannot be recovered
from their database URL. Restore them from a backup or re-upload them through the
owner account. The placeholder handles unavailable files; do not reseed or erase
user listings to hide missing photos.

## Verification

Run the normal backend/frontend checks and `test/cloudinaryPhotos.test.js`.
The cloud tests use synthetic provider responses and temporary local servers.
They cover validated upload, metadata removal, stable URLs, restart behavior,
replacement, deletion, permission checks, unsafe paths and safe provider failures.
They do not claim a real Cloudinary or Atlas integration pass.

Live verification requires connected service accounts and the private runtime
settings. Record the actual Render URL and deploy result separately from local
tests. No seed/reset or real email is sent by routine CI.

## Local migration checks

The full fixture suites passed: 875 backend tests and 301 frontend tests. Lint and
frontend production build passed. Review then found a slow remote-cleanup path
that could exceed the browser DELETE timeout. Cleanup is now capped at five
seconds, and all 12 focused cloud-photo tests pass, including the stalled-provider
regression. No live provider pass is claimed by these fixture results.
