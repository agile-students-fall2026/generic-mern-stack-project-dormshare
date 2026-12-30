# Desktop product experience

## Goal

Hiring managers are likely to evaluate DormShare on a laptop or desktop. The desktop product should use the available space deliberately and remain easy to navigate, read and operate. Preserve functional mobile layouts and existing authorization rules.

## Requirements

- Test laptop sizes including 1280x720 and 1366x768, standard desktop at 1440x900 and 1920x1080, and a wide monitor size.
- Keep reading text and forms constrained. Use broader layouts for catalogs, dashboards and messaging where they improve the task.
- Keep desktop navigation discoverable during scrolling, with visible keyboard focus and unobscured heading or fragment targets.
- Make marketplace filtering, ordering, item detail reading and rental actions useful on desktop. Public browsing must stay public, and interactions must retain authentication gates.
- Let desktop messaging show the conversation list and selected chat together. Preserve URL selection, mobile back behavior, privacy, polling and draft references.
- Improve activity dashboards without inventing metrics or removing existing filtering and error behavior.
- Make the welcome page a clear entry into the product, including a working marketplace search.
- Check mouse, keyboard, scrolling, long content, short viewports, loading, errors and empty states. Keep query-only filters from unexpectedly stealing focus.
- Use local synthetic data and refresh representative screenshots. Do not contact real members or change live provider data.
- Record actual browser and viewport coverage. CSS reflow checks are not proof of physical Windows testing or browser zoom unless those were actually exercised.

## Delivery

Keep the current stack and brand. Use focused changes, appropriate regression checks and independent requirements and code reviews. Resolve findings and merge after CI passes without requesting human reviewers. Live hosting remains dependent on access to the existing Atlas project.
