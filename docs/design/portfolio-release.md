# DormShare portfolio release

## Purpose

DormShare began as a class group project. It is now being adapted into a public portfolio application. Preserve that attribution while making the product and repository useful to visitors and hiring managers.

## Product requirements

- Accept valid email addresses without an NYU domain restriction.
- Let visitors open, search, filter and browse the marketplace and listing details without signing in.
- Require authentication for actions that contact or affect another user. This includes booking, messaging, reporting, reviewing and posting requests or listings.
- Keep authorization checks on the server. A hidden button is not sufficient protection.
- Preserve account verification, ownership checks and existing user data.
- Make sign-in prompts clear and preserve the intended destination when practical.
- Audit the full workflow for broken navigation, error handling, empty states, mobile layout and accessibility. Fix material issues.
- Keep the application on the approved free Render service with persistent Cloudinary photos, Atlas and Brevo.

## Repository requirements

- Put the verified live application link near the top of the README and in repository metadata.
- Explain the original class group work and the later portfolio adaptation without claiming sole authorship.
- Include useful screenshots of the real application in the repository. Use public or synthetic content and exclude secrets and private conversations.
- Explain product features, architecture, engineering decisions, local setup, tests and hosting limits in plain English.
- Keep historical course evidence available without making grading instructions the main entry point.
- Record real validation results. Do not describe unfinished deployment or untested flows as complete.

## Delivery workflow

- Use isolated branches and focused PRs.
- Do not request human reviewers, tag former collaborators or send them notifications.
- Have independent agents review each PR. Fix findings and rerun relevant checks before merging.
- Merge and deploy passing changes under the owner's authorization.
- Prefer connectors and CLIs. Use the browser for gaps, visual checks and required manual account steps.
- Collect nonblocking questions for the end and proceed with sensible defaults.

## Release verification

- Guest marketplace and detail pages work on direct navigation and refresh.
- Registration accepts a non-NYU email while malformed addresses are rejected.
- Every protected user action rejects unauthenticated API calls.
- Registration, verification, sign-in and return navigation have clear states.
- Owner and renter workflows retain ownership and booking protections.
- Photos survive a restart or redeploy.
- Automated checks pass and independent reviews have no unresolved blockers.
- The deployed health endpoint and representative public pages pass real checks.
- Screenshots, README and repository metadata match the deployed product.

## Live hosting status

The approved free Render service is [dormshare-gsqz](https://dormshare-gsqz.onrender.com). Atlas access is connected and the existing production database is intact. The owner approved the two documented Render outbound ranges. New signing secrets were authorized earlier. Public access, verified registration, rentals, messages, photo storage and redeploy persistence passed real checks on December 31, 2026. See the [live release report](../testing/live-release.md) for evidence and limits. Never seed or reset production as part of a release.

## Implementation checks

- The initial public release verified public reads, 49 anonymous protected-route rejections, cross-user protection, general email validation and Quick Borrow expiry. Its browser fixtures covered direct and refreshed browsing, account gates and the non-NYU signup return journey.
- The later [quality audit](../testing/quality-audit.md) records 901 backend tests and 306 frontend tests, lint, production build and signed-in workflow checks.
- The [desktop release](../testing/desktop-experience.md) adds 162 layout measurements per browser across nine viewport sizes, plus keyboard, search, messaging and scroll checks. Chromium and Firefox passed in Linux CI on final desktop head `7bedaa4`.
- Real rendered screenshots with synthetic data are stored in `docs/screenshots/`. They show the desktop release and a mobile marketplace view.
- The [final polish report](../testing/final-release-polish.md) covers route titles, calendar focus, sign-in errors, request cancellation, render recovery and empty marketplace behavior.
- Course logger: retired from the current tree. Its workflow and dependency files remain in [project history](../project-history.md).
- Hosting: runtime keys are saved privately in the approved free Render service. The [live release report](../testing/live-release.md) records actual provider checks, controlled test records and persistence after a full redeploy.

Independent review found one recovery retry link that discarded the intended destination. It was fixed and covered through code retry, expired reset permission, successful reset and sign-in to the exact rental URL. Final UI copy uses member and neighborhood language while retaining existing database field names. The welcome screen no longer advertises demo access that production disables.
