# Quick Borrow messaging and source references (#253)

Quick Borrow's message action opens the requester's chat with a removable draft
card. Listing/booking actions attach their listing; item-request actions attach
the request. Opening a chat sends nothing. The existing item-response form still
submits a message/offer explicitly and offers the same removal control.

## Storage and compatibility

- `Conversation.listingId` is a positive Number for existing listing chats, or
  `null` for a direct chat. Participant IDs and numeric conversation/message IDs
  retain their existing types.
- Keep the existing unique `{ listingId: 1, participantKey: 1 }` index. MongoDB
  indexes the `null` value too, so it permits one direct chat per canonical pair
  alongside that pair's existing listing chats. No index drop, collection reset,
  ID rewrite or backfill is required. Concurrent starts recover the winning chat.
- A direct start requires an open Quick Borrow/item request whose requester is
  the chosen recipient, plus a real recipient account. Existing listing starts
  retain the published-owner/booking rules. Neither kind permits self-messaging.
- Rental offers remain listing-based. The server rejects offers in direct chats;
  the UI directs users to the listing to make an offer.
- Messages may store `reference: { type: "listing" | "quick" | "item", id: Number }`.
  Store no client labels, URLs, images or account fields. Older messages need no
  reference field and remain readable.
- The API resolves a card on each read. Its source must belong to a participant
  and remain published/open. Unavailable sources return just type, ID and
  `available: false`; readable message text remains. Active cards add a title,
  source link and supported listing image. Repeated identities within one chat
  share a lookup during serialization.
- Bootstrap validation accepts direct chats and historical chats whose listing
  has disappeared. Seed validation separately requires real related fixture
  records. Reporting a direct chat does not invent a listing reference.

## API additions

All paths below are relative to `/api/conversations`; existing JWT and
participant authorization apply.

| Method/path | Input or response |
| --- | --- |
| `POST /` | Existing listing input, or `{ participantId, reference: { type: "quick" or "item", id } }` with listingId omitted for a direct chat |
| `GET /:id/participants` | The two public directory records `{ id, name }`, using current chosen names |
| `POST /:id/reference` | `{ reference: { type, id } }`; returns a resolved draft card or safe unavailable state |
| `POST /:id/messages` | Existing text input plus optional source identity |
| `POST /:id/offers` | Existing listing-offer input plus optional source identity |

Malformed/forged reference shapes return 400. Sending an unavailable or unrelated
reference returns 409 before inserting a message. Omitting it sends text normally.
The legacy optional first text on a conversation start remains supported; source
buttons omit it. The preview endpoint never sends or persists a message.

Item-response input adds optional JSON boolean `includeReference` (default true).
False sends the response without a card. Messages/offers and the response links
still share the existing transaction and requester/responder privacy rules. An
item-reference chat message sent by the responder also records its message ID on
the request in one transaction; the requester's reply is not a response to their
own request. Removing the reference produces an ordinary chat reply.

## Draft behavior

A source action creates a new navigation entry identity. Different sources or
recipients mount independent composer state. The server preview is only a draft:
it is never attached automatically to ordinary replies opened from Messages.
Removal retains text/recipient and clears the navigation attachment, including
after reload. A successful send clears only the submitted text/reference; later
edits or removal survive. Failures retain current state. Late opens and completed
actions cannot navigate an unmounted source/composer back into view.

Quick Borrow card links select the referenced public board card through the
normal own/other request APIs, so its requester can open it as well as the sender.
Sent cards have no removal control and persist with message identity in Atlas.

## Verification and release gates

- Backend route/model tests cover direct starts/reuse, malformed and unrelated
  sources, participant isolation, chosen names, text-only removal, safe history,
  direct-offer rejection, reports and item responses with/without cards.
- Real-schema seed tests apply a direct-chat/reference fixture twice, preserve
  later messages and allow the counter to advance above existing IDs. Fresh demo
  fixtures include a listing reference on the existing message. Insert-only
  reseeding deliberately does not alter older stored messages to retrofit cards.
- Frontend service tests cover direct chat creation, source-only submission,
  resolved history and own/other Quick Borrow links; draft helpers cover newer
  text and reference removal/replacement during sends.
- Connected-browser checks against synthetic Express fixtures verified desktop
  and 390px mobile navigation, the selected recipient, no automatic send, chat
  reuse, keyboard removal, text-only and attached sending, reload/history, listing
  and booking entry points, direct item-request entry, failed-send retention and
  removal surviving another failed retry. A second demo participant read the sent
  card and opened their own referenced request successfully.
- The product owner executed the standalone browser regression on functional
  commit `8aff76e`; both 1280px and 390px runs passed. The supplied output confirms
  recipient selection, no auto-send, keyboard removal, delayed failure/retry,
  reload/history, source isolation, listing/booking/item actions and receiver
  visibility. The local tracked application and script matched that commit.
- The product owner confirmed the local Atlas run working after the rollback fix
  on `8aff76e`. No exact passing count was supplied, so none is claimed. The agent's
  own Atlas connection remains unavailable; live success is attributed to the
  product owner's run. Isolated cases cover direct-chat concurrency, reconnect,
  participant isolation, safe history and response/close transaction consistency.
- Integrated master `07d63c0` after #250 merged. Resolved the shared conversation,
  inbox, synchronization-helper and test conflicts, preserving source-specific
  draft isolation, removable cards, chosen participant names and polling guards.
  Messages and offers both pause polling while saving; leaving a chat invalidates
  pending refreshes before they can update the shared cache.
- Combined validation: 785 backend tests and 260 frontend tests pass, along with
  frontend lint and the production build. A real Express/service/cache regression
  confirms a delayed poll cannot erase a newly sent Quick Borrow reference from
  either the screen or cache, and subsequent polling still works.
- The live Atlas and desktop/mobile browser results above predate this integration;
  they are not claimed as new runs on the combined branch. Repeat the standalone
  browser regression locally before merge. Complete #199's coordinated
  development-database seed-twice check afterward.

No live application database was seeded, private settings changed, or real email
sent during this work. Leave #253 open until review and outstanding verification
are complete.


### Reference rollback fix

The product owner's Atlas run exposed a 500 in the response/close race. The safe
diagnostic identified `StrictModeError` in Mongoose's transaction document reset.
The embedded reference inherited `versionKey: "__v"`, despite having no such
schema path. Resetting a tracked reference after abort therefore attempted to set
an unknown field under `strict: "throw"`, masking both the intended 409 and
transient errors that the driver needs to retry.

Set `versionKey: false` on the embedded reference only. Strict field validation,
parent message versioning, the public/storage shape and transaction atomicity
remain intact. No record/index migration or generic 500-to-409 conversion is used.

`messageReferenceTransaction.test.js` reproduces the exact failure without Atlas:
it uses the actual Mongoose transaction wrapper, actual MongoDB ClientSession and
driver retry logic, with collection IO replaced by a synthetic adapter. Both tests
failed before the change. Afterward, aborting referenced text/offer saves preserves
the original 409 and commits no messages; a transient failure retries and commits
only the successful attempt. Plain object session fakes do not exercise this path
because Mongoose clones them rather than sharing the real session's tracking map.

The product owner subsequently confirmed the local Atlas run working on this
fix. Integration after #250 is complete; a combined browser rerun and teammate
review remain before merge.
