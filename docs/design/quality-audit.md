# Product quality and security audit

## Goal

Improve DormShare as a maintained portfolio application. Audit complete user journeys and meaningful controls, fix concrete defects, and validate the changes. Do not claim that testing proves the absence of every possible bug or security issue.

## Product decision

Quick Borrow is a second form for the same unavailable-item request use case. Consolidate creation into one Requests flow. The marketplace is for finding listed items. Requests help members find an item that is not listed.

Preserve existing request records and message references. Keep old links usable. Do not add a separate hourly rental system, reset data or delete legacy records as part of this change.

## Audit areas

- Registration, verification, recovery, sign-in, profile setup and safe return navigation.
- Public marketplace, filters, listing details, saved items and reputation.
- Listing drafts, photos, publishing, pausing and validation.
- Requests, replies, offers, booking decisions, cancellations and extensions.
- Inbox, chat, pickup, return, reviews, notifications and reporting.
- Dead buttons, route mismatches, fake success, missing retry or back navigation, and stale state.
- Keyboard focus, screen reader labels, loading, errors, empty states, responsive layout and visual consistency.
- Authentication admission, ownership, private response fields, input limits, injection, uploads, trusted proxies, error handling and resource limits.
- Dependencies, accidentally committed secrets and delivery configuration.

Use local isolated fixtures for functional and security checks. Do not contact real members, send live email, seed production or modify production records. Existing Atlas access remains a separate hosting dependency.

## Delivery

Record concrete findings, fixes, checks and remaining gaps in an audit report. Keep the existing stack and data contracts where practical. Use independent requirements and code reviews for each PR, resolve blockers, run appropriate checks, then merge under the owner's authorization. Do not request human reviewers or tag former collaborators.
