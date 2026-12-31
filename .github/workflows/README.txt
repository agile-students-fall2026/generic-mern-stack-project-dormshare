Current portfolio automation

ci.yml runs the Node application, browser, deployment and image checks.
render-deploy.yml queues an explicitly enabled Render deployment after CI.
Legacy Droplet deployment automation remains disabled by default.

The course event logger and its Python dependency manifests have been retired.
See docs/project-history.md and historical commit 6ece545 for the original files.
The remaining historical course sources do not require installing those packages.
