# Working on DormShare

DormShare is maintained as a portfolio application after its original class group project. Preserve existing attribution and historical evidence. Use simple, clear English in code comments, issues and documentation.

## Change workflow

1. Start an isolated feature branch from `master`.
2. Define the intended behavior and keep the change focused.
3. Add meaningful regression coverage for changed behavior.
4. Run the checks relevant to the change.
5. Open a PR with the problem, result and validation evidence.
6. Run independent agent reviews for requirements and code quality. Resolve material findings.
7. Merge after CI passes, then verify the deployed behavior.

Do not request human PR reviewers or tag former collaborators. Keep changes reviewable and avoid direct commits to `master`. The owner has authorized independent agent reviews, merges and free-service deployments for the portfolio release. Paid resources still need explicit approval.

Legacy course event logging is disabled by default. The old Droplet workflow is retained for history and is opt-in. The Render workflow queues the exact checked master commit after CI passes when its service-specific hook and enable flag are configured. See the [hosting guide](docs/deployment/free-hosting.md#deployment-automation).

## Local development

Follow the [root setup guide](README.md#run-locally). Use Node.js 22 and `npm ci` in each application. Backend and frontend tests use shared dependencies, so install both even when changing only the frontend.

Use your own development database and email configuration. Never commit `.env` files, provider keys, passwords, session tokens or private user content. Never seed or reset production to create a test or screenshot. Atlas integration checks must use the dedicated test database described in the [backend guide](back-end/README.md).

## Checks

```bash
npm --prefix back-end run test:coverage
npm --prefix front-end test
npm --prefix front-end run lint
npm --prefix front-end run build
node --test deploy/test/*.test.cjs
```

Use focused tests during development and the full appropriate suite before merge. Fixture tests send no live email and do not use production Atlas data. Optional browser checks are documented in [front-end/README.md](front-end/README.md).

Review public routes as a guest and private actions with the correct participant, an unrelated account and no session. Check loading, error, empty and mobile states when changing UI. Preserve user input on failures and reject stale responses.

## Documentation and screenshots

Keep the README focused on the product, architecture and how to evaluate the project. Describe class origins and later portfolio adaptation honestly. Record actual test and deployment results, not intended outcomes.

Screenshots must show public or synthetic sample data. Exclude credentials, private messages, personal contact details and browser account controls. Keep screenshot paths relative so they render on GitHub.
