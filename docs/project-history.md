# Project history

DormShare began as a group project for an NYU software engineering course. The original product focused on temporary rentals within a verified university community. Its delivery progressed from product design and a frontend prototype to an Express API, MongoDB persistence, JWT authorization and a Docker deployment.

After the course ended, the project was adapted for portfolio use. The later release opens registration to valid email addresses from any domain, makes marketplace browsing public, preserves authentication for user interactions and moves hosting to Render with persistent Cloudinary photos. The release also audits complete workflows and updates the repository for readers evaluating the product and engineering work.

The Git history retains individual contributions to the original group project and to later changes. Portfolio maintenance extends the shared foundation rather than claiming sole authorship.

## Original design and engineering records

- [UX design](../UX-DESIGN.md)
- [Database and API contract](design/197-database-contract.md)
- [Original production runbook](deployment/runbook.md)
- [Original authentication evidence](deployment/267-live-auth-evidence.md)
- [Original persistence evidence](deployment/268-live-persistence-evidence.md)
- [Original Droplet setup](deployment/droplet-setup.md)

The DigitalOcean Droplet was destroyed. Its old DuckDNS URL is retired. Dated deployment evidence documents the former environment and does not describe the current service.

## Current portfolio release

- [Release requirements and verification](design/portfolio-release.md)
- [Render and Cloudinary hosting](deployment/free-hosting.md)

The obsolete Python course event logger was retired from the current tree after the class ended. Its workflow and Pipenv/requirements manifests remain in [historical commit 6ece545](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/tree/6ece545/.github/workflows). The current application, CI and Docker image do not need those Python dependencies.

The automatic Claude, Cursor and VS Code course credit hooks are also retired. Their activation files were removed so portfolio clones do not report editor activity to the former course service. The original script and config remain as inert historical source in `.automations`. The original editor hook settings are available in [commit 6ece545](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/tree/6ece545). Legacy Droplet deployment automation remains disabled by default.

- [Portfolio launch verification](testing/live-release.md)
