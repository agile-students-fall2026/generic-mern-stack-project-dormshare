# Unread navigation indicators (#298)

Notifications and Messages show red count badges in desktop and mobile navigation.
Zero counts are hidden, visible counts stop at 99+, and link labels expose the
full count to assistive technology. Existing navigation styles remain intact.

Use the existing authenticated notifications endpoint and persisted read markers.
The bell counts all unread alerts. Messages counts unread Message-category alerts,
which currently represent the latest incoming message or offer per conversation.
These are shared alert acknowledgements, not a separate message-read receipt system:
marking a message notification read also clears its Messages indicator.

Load on sign-in and route changes, refresh every 15 seconds while visible, and
refresh on focus or returning to the tab. Successful read/unread/read-all actions
update counts immediately. Keep the last known counts if a refresh fails. A
per-account store and request versions prevent old responses restoring stale counts.

Opening the inbox list does not mark anything read. A visible conversation marks
only the alert for its loaded latest incoming message. If a newer reply arrived
meanwhile, the existing API rejects the obsolete alert rather than acknowledging
that unseen reply. Hidden tabs do not mark messages read.

## Implementation and validation

1. Add a tested notification-count store and successful-mutation subscription.
2. Connect navigation badges and visible-conversation acknowledgement hooks.
3. Test refresh failures, mutation races, account cleanup and unseen-reply safety.
4. Verify desktop/mobile browser flows using synthetic accounts and local Express.
5. Run frontend tests, lint/build and relevant backend notification tests. Open a
   separate draft PR for peer review. No production data or configuration changes.

## Verified locally

- 274 frontend tests and 79 notification/conversation API tests passed.
- Frontend lint and production build passed.
- Synthetic browser checks passed at 1280, 390 and 320 pixels: inbox versus
  conversation reads, read/unread/read-all, incoming replies, reload, hidden-tab
  acknowledgement, sign-out and account switching. No horizontal overflow.
- Standards and feature checks found no blocking issues.
