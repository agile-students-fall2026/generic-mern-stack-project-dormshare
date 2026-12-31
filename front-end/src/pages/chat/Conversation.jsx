import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import OfferForm from './OfferForm'
import MessageReference from '../../components/MessageReference.jsx'
import { createChatSync, referenceAfterSend } from './conversationState'
import { useAutoRefresh } from './useAutoRefresh'
import { useChatDraft } from './useChatDraft.js'
import { useReadMessageAlert } from './useReadMessageAlert.js'
import { CURRENT_USER_ID, formatDate, getListing } from '../../services/bookings'
import ListingImage from '../../components/ListingImage.jsx'
import { fetchBooking } from '../../services/bookingsApi.js'
import { formatSentAt, getLatestOffer, getOtherParticipant, getPendingOffer } from '../../services/chat'
import {
  acceptChatOffer, declineChatOffer, fetchChatParticipants, fetchConversation, loadConversation, sendChatMessage, sendChatOffer,
} from '../../services/chatApi'
import { cacheConversation } from '../../services/mockDataService'

const OFFER_STATUS_LABELS = {
  pending: 'Waiting for reply',
  accepted: 'Accepted',
  declined: 'Declined',
  countered: 'Replaced by a new offer',
}

// Reveal the full control and its focus outline inside a crowded desktop footer.
function revealFooterFocus({ currentTarget: footer, target }) {
  const control = target.closest('a, button, input, select, textarea')
  if (!control || getComputedStyle(footer).overflowY !== 'auto') return
  requestAnimationFrame(() => {
    if (!footer.isConnected || document.activeElement !== control) return
    const bounds = control.getBoundingClientRect()
    const area = footer.getBoundingClientRect()
    const top = area.top + footer.clientTop + 6
    const bottom = area.top + footer.clientTop + footer.clientHeight - 6
    if (bounds.top < top) footer.scrollTop -= top - bounds.top
    else if (bounds.bottom > bottom) footer.scrollTop += bounds.bottom - bottom
  })
}

// One conversation with messages and rental offers (prototype m19, offer dialog m20).
// Loads from the API (#104); unknown and other people's conversations show as not found.
function Conversation({ conversationId, initialReference, sourceRequestId }) {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    Promise.all([fetchConversation(conversationId), fetchChatParticipants(conversationId)]).then(
      ([conversation, participants]) => { if (current) setResult({ conversation, participants }) },
      (error) => { if (current) setResult({ error }) },
    )
    return () => { current = false }
  }, [conversationId, attempt])

  // A chat switch starts a fresh view and timer after its own data loads.
  const loaded = result?.conversation && String(result.conversation.id) !== String(conversationId) ? null : result
  if (loaded?.conversation) {
    return <ConversationView key={loaded.conversation.id} initialConversation={loaded.conversation} initialReference={initialReference} sourceRequestId={sourceRequestId} participants={loaded.participants} />
  }

  const notFound = loaded?.error && [403, 404].includes(loaded.error.status)
  return (
    <section className="chat-thread chat-thread--loading" aria-label="Conversation">
      {!loaded ? (
        <p className="ds-feedback" role="status">Loading conversation...</p>
      ) : notFound ? (
        <p className="ds-feedback">Conversation not found.</p>
      ) : (
        <>
          <p className="ds-feedback ds-feedback--error" role="alert">
            Could not load this conversation. {loaded.error.message}
          </p>
          <button type="button" className="ds-button ds-button--secondary" onClick={() => {
            setResult(null)
            setAttempt((value) => value + 1)
          }}>Try again</button>
        </>
      )}
      <Link to="/inbox" className="ds-text-link">Back to messages</Link>
    </section>
  )
}

function ConversationView({ initialConversation, initialReference, participants, sourceRequestId }) {
  const navigate = useNavigate()
  const location = useLocation()
  const active = useRef(false)
  const saving = useRef(false)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const [conversation, setConversation] = useState(initialConversation)
  const history = useRef(null)
  const followLatest = useRef(true)
  const heading = useRef(null)
  useEffect(() => {
    if (window.matchMedia('(max-width: 1023px)').matches) heading.current?.focus({ preventScroll: true })
  }, [])
  const latestMessageId = conversation.messages.at(-1)?.id
  useEffect(() => {
    if (followLatest.current && history.current) history.current.scrollTop = history.current.scrollHeight
  }, [latestMessageId])
  useReadMessageAlert(conversation)
  const [draft, setDraft, prepareDraftSend] = useChatDraft(initialConversation.id)
  const messageInput = useRef(null)
  const [reference, setReference] = useState(initialReference ?? null)
  const consumeEntryReference = () => navigate(`${location.pathname}${location.search}`, {
    replace: true, state: { ...location.state, draftReference: null },
  })
  const [offerFormOpen, setOfferFormOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [actionError, setActionError] = useState(null)
  // Keeps this chat in step with the server. A refresh is skipped while any of your
  // own changes (message, offer, accept, decline) is saving, and its result is shown
  // and cached only if nothing newer came first, so it can't roll anything back.
  const [sync] = useState(() => createChatSync({
    load: () => loadConversation(initialConversation.id),
    apply: (next) => {
      setConversation(cacheConversation(next))
      if (next.availability === 'listing_unavailable') setOfferFormOpen(false)
    },
  }))
  const showConversation = (next) => {
    if (active.current) sync.show(next)
  }
  // Leaving the chat stops it, so a refresh still in flight can't write to the cache.
  useEffect(() => {
    sync.start()
    return () => sync.stop()
  }, [sync])

  // Picks up messages and offer changes from the other student.
  useAutoRefresh(() => sync.refresh())

  const listing = getListing(conversation.listingId)
  // Refresh reads carry current availability even when the bootstrap listing is stale.
  const listingUnavailable = conversation.listingId != null && (conversation.availability != null
    ? conversation.availability === 'listing_unavailable'
    : listing?.status !== 'published')
  const other = getOtherParticipant(conversation, CURRENT_USER_ID)
  // Students who signed up after the app loaded aren't in the cached user list yet.
  const otherId = conversation.participantIds.find((id) => id !== CURRENT_USER_ID)
  const otherName = participants.find((student) => student.id === otherId)?.name ?? other?.name ?? 'Member'
  const pendingOffer = getPendingOffer(conversation)
  const latestOffer = getLatestOffer(conversation)
  const canRespond = pendingOffer && pendingOffer.senderId !== CURRENT_USER_ID
  // Declining an offer does not withdraw the date request. Keep its explicit
  // binding while that negotiation continues, including after reopening chat.
  const contextRequestId = sourceRequestId ??
    (['pending', 'declined'].includes(latestOffer?.status) ? latestOffer.sourceRequestId : undefined)
  const [sourceResult, setSourceResult] = useState(null)
  const [sourceAttempt, setSourceAttempt] = useState(0)
  useEffect(() => {
    if (!contextRequestId) return undefined
    let current = true
    fetchBooking(contextRequestId).then(
      (booking) => { if (current) setSourceResult({ id: String(contextRequestId), booking }) },
      (error) => { if (current) setSourceResult({ id: String(contextRequestId), error }) },
    )
    return () => { current = false }
  }, [contextRequestId, sourceAttempt])
  const source = sourceResult?.id === String(contextRequestId) ? sourceResult : null
  // An explicit request link and a pending offer keep their stale-state guard.
  // A declined negotiation whose request has since ended can start a new rental.
  const requestId = !sourceRequestId && latestOffer?.status === 'declined' &&
    source?.booking && source.booking.status !== 'requested' ? undefined : contextRequestId
  const sourceReady = !contextRequestId || (!requestId && Boolean(source?.booking)) ||
    (source?.booking?.status === 'requested' && source.booking.listingId === conversation.listingId)
  const offerInitial = requestId
    ? (latestOffer?.sourceRequestId === Number(requestId) ? latestOffer : source?.booking)
    : latestOffer

  // Runs one change against the API. Buttons are disabled while it is in flight, and a
  // failure keeps the draft. After a failure the conversation is reloaded, so an offer
  // the other student already answered or countered stops showing as pending. That
  // reload is shown only if nothing newer (such as a successful retry) came first.
  const run = async (action) => {
    if (saving.current) return false
    saving.current = true
    setPending(true)
    setActionError(null)
    try {
      await sync.save(action)
      return true
    } catch (error) {
      if (!active.current) return false
      setActionError(error)
      if (requestId) setSourceAttempt((value) => value + 1)
      sync.refresh().catch(() => {})
      return false
    } finally {
      saving.current = false
      if (active.current) setPending(false)
    }
  }

  const handleSend = async (e) => {
    e.preventDefault()
    const sentDraft = draft
    const text = sentDraft.trim()
    if (!text) return
    const completeDraftSend = prepareDraftSend()
    const sentReference = reference
    const sent = await run(async () => showConversation(await sendChatMessage(conversation.id, text, sentReference)))
    if (sent) completeDraftSend(sentDraft)
    // Keep anything typed while the message was sending.
    if (sent && active.current) {
      setReference((current) => referenceAfterSend(current, sentReference))
      consumeEntryReference()
    }
  }

  // Rejects on failure so the offer form can show the message and keep its values.
  // Counts as saving, so refreshes pause until the offer is saved or fails.
  const handleOffer = async (offer) => {
    if (saving.current) throw new Error('Please wait for the current message to finish.')
    saving.current = true
    setPending(true)
    const sentReference = reference
    try {
      await sync.save(async () => showConversation(await sendChatOffer(conversation.id, { ...offer, ...(requestId ? { sourceRequestId: Number(requestId) } : {}) }, sentReference)))
      if (active.current) {
        setReference((current) => referenceAfterSend(current, sentReference))
        consumeEntryReference()
        setOfferFormOpen(false)
        if (sourceRequestId) navigate(`/inbox?conversation=${conversation.id}`, { replace: true, state: { ...location.state, draftReference: null } })
      }
    } catch (error) {
      if (active.current) {
        if (requestId) setSourceAttempt((value) => value + 1)
        sync.refresh().catch(() => {})
      }
      throw error
    } finally {
      saving.current = false
      if (active.current) setPending(false)
    }
  }

  const handleAccept = () => run(async () => {
    const booking = await acceptChatOffer(conversation.id, pendingOffer.id)
    if (active.current) navigate(`/bookings/${booking.id}`)
  })

  const handleDecline = () => run(async () => {
    showConversation(await declineChatOffer(conversation.id, pendingOffer.id))
  })

  return (
    <section className="chat-thread" aria-labelledby="chat-participant-heading">
      <Link to="/inbox" className="ds-text-link chat-back">← Messages</Link>

      <header className="ds-message-surface chat-card chat-row chat-thread-header">
        {conversation.listingId != null && <ListingImage listingId={conversation.listingId} alt={listing?.title ?? ''} />}
        <div className="chat-row-text">
          <h2 id="chat-participant-heading" ref={heading} tabIndex={-1}>{otherName}</h2>
          <p className="chat-item-title">{conversation.listingId == null ? 'Direct conversation' : listing?.title ?? 'Listing unavailable'}</p>
          <p className="chat-time">
            {other?.completedRentals != null && <>{other.completedRentals} completed rentals · </>}
            {listing && <>${listing.price}/day</>}
          </p>
        </div>
      </header>

      <ol className="chat-messages" ref={history} tabIndex={0} aria-label="Message history" onScroll={() => {
        const element = history.current
        followLatest.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
      }}>
        {conversation.messages.length === 0 && <li className="chat-history-empty">No messages yet. Send a message to start making plans.</li>}
        {conversation.messages.map((m) => {
          const mine = m.senderId === CURRENT_USER_ID
          return (
            <li key={m.id} className={mine ? 'chat-message chat-message--mine' : 'chat-message'}>
              {m.reference && <MessageReference reference={m.reference} />}
              {m.type === 'offer' ? (
                <div className={`ds-message-surface chat-offer chat-offer--${m.status}`}>
                  <h3>Rental offer · ${m.totalPrice} total</h3>
                  {m.sourceRequestId && <p>Updates rental request #{m.sourceRequestId}</p>}
                  <p>{formatDate(m.startDate)} – {formatDate(m.endDate)}</p>
                  <div className="chat-offer-status">
                    <span className="ds-status">{OFFER_STATUS_LABELS[m.status]}</span>
                    {m.bookingId && <Link to={`/bookings/${m.bookingId}`} className="ds-text-link">View booking</Link>}
                  </div>
                </div>
              ) : (
                <p className="chat-bubble">{m.text}</p>
              )}
              <span className="chat-time">{mine ? 'You' : otherName} ·{formatSentAt(m.sentAt)}</span>
            </li>
          )
        })}
      </ol>

      <div className="chat-thread-footer" onFocusCapture={revealFooterFocus}>
        {actionError && (
          <p className="ds-feedback ds-feedback--error" role="alert">
            Could not update this conversation. {actionError.message}
          </p>
        )}

        {listingUnavailable && <p className="ds-message-meta" role="status">This listing is no longer available. You can still read this chat and send messages.</p>}
        {requestId && <p className="ds-message-meta">
          {source?.error ? 'Could not load the rental request.' : !source ? 'Loading rental request...' : sourceReady ? 'This offer updates the pending rental request.' : 'This rental request is no longer pending.'}{' '}
          {source?.error && <button className="ds-text-link" type="button" onClick={() => { setSourceResult(null); setSourceAttempt((value) => value + 1) }}>Retry request</button>}{' '}
          <Link className="ds-text-link" to={`/bookings/${requestId}`}>View request</Link>
        </p>}
        <div className="chat-actions" aria-busy={pending}>
          {canRespond && !listingUnavailable && (
            <button type="button" className="ds-button ds-button--primary" disabled={pending || !sourceReady} onClick={handleAccept}>
              {pending ? 'Saving...' : 'Accept and view booking'}
            </button>
          )}
          {!listingUnavailable && <button type="button" className="ds-button ds-button--secondary" disabled={pending || conversation.listingId == null || !sourceReady} onClick={(e) => {
            e.currentTarget.focus()
            setOfferFormOpen(true)
          }}>
            {latestOffer ? 'Make / counter offer' : 'Make an offer'}
          </button>}
          {canRespond && (
            <button
              type="button"
              className="ds-button ds-button--secondary ds-message-danger"
              disabled={pending}
              onClick={handleDecline}
            >
              Decline offer
            </button>
          )}
        </div>

        {conversation.listingId == null && <p className="ds-message-meta">To make a rental offer, open a chat from the item's listing.</p>}

        <form className="chat-send" onSubmit={handleSend}>
          {reference && <MessageReference reference={reference} onRemove={() => { setReference(null); consumeEntryReference() }} />}
          <label htmlFor="chat-message">Message</label>
          <div className="chat-send-row">
            <input
              ref={messageInput}
              id="chat-message"
              className="ds-field"
              placeholder="Write a message"
              maxLength={1000}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button type="submit" className="ds-button ds-button--primary" disabled={!draft.trim() || pending}>
              {pending ? 'Sending...' : 'Send'}
            </button>
          </div>
        </form>

        {draft && <div className="chat-draft-tools">
          <p className="ds-message-meta">Unsent text is kept during app navigation. Reloading or signing out clears it.</p>
          <button className="ds-text-link" type="button" disabled={pending} onClick={() => { setDraft(''); messageInput.current?.focus() }}>Discard draft</button>
        </div>}

        <Link to={`/report?conversationId=${conversation.id}`} className="ds-text-link chat-report">Report conversation</Link>
      </div>

      {offerFormOpen && !listingUnavailable && (
        <OfferForm
          listing={listing}
          initialOffer={offerInitial}
          onSubmit={handleOffer}
          onCancel={() => setOfferFormOpen(false)}
        />
      )}
    </section>
  )
}

export default Conversation
