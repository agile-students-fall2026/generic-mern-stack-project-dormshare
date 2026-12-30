import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import OfferForm from './OfferForm'
import MessageReference from '../../components/MessageReference.jsx'
import { createChatSync, draftAfterSend, referenceAfterSend } from './conversationState'
import { useAutoRefresh } from './useAutoRefresh'
import { useReadMessageAlert } from './useReadMessageAlert.js'
import { CURRENT_USER_ID, formatDate, getListing } from '../../services/bookings'
import ListingImage from '../../components/ListingImage.jsx'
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

// One conversation with messages and rental offers (prototype m19, offer dialog m20).
// Loads from the API (#104); unknown and other people's conversations show as not found.
function Conversation({ conversationId, initialReference }) {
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
    return <ConversationView key={loaded.conversation.id} initialConversation={loaded.conversation} initialReference={initialReference} participants={loaded.participants} />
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

function ConversationView({ initialConversation, initialReference, participants }) {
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
  const [draft, setDraft] = useState('')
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
    apply: (next) => setConversation(cacheConversation(next)),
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
  const other = getOtherParticipant(conversation, CURRENT_USER_ID)
  // Students who signed up after the app loaded aren't in the cached user list yet.
  const otherId = conversation.participantIds.find((id) => id !== CURRENT_USER_ID)
  const otherName = participants.find((student) => student.id === otherId)?.name ?? other?.name ?? 'Member'
  const pendingOffer = getPendingOffer(conversation)
  const latestOffer = getLatestOffer(conversation)
  const canRespond = pendingOffer && pendingOffer.senderId !== CURRENT_USER_ID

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
    const sentReference = reference
    const sent = await run(async () => showConversation(await sendChatMessage(conversation.id, text, sentReference)))
    // Keep anything typed while the message was sending.
    if (sent && active.current) {
      setDraft((current) => draftAfterSend(current, sentDraft))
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
      await sync.save(async () => showConversation(await sendChatOffer(conversation.id, offer, sentReference)))
      if (active.current) {
        setReference((current) => referenceAfterSend(current, sentReference))
        consumeEntryReference()
        setOfferFormOpen(false)
      }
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

      <div className="chat-thread-footer">
        {actionError && (
          <p className="ds-feedback ds-feedback--error" role="alert">
            Could not update this conversation. {actionError.message}
          </p>
        )}

        <div className="chat-actions" aria-busy={pending}>
          {canRespond && (
            <button type="button" className="ds-button ds-button--primary" disabled={pending} onClick={handleAccept}>
              {pending ? 'Saving...' : 'Accept and view booking'}
            </button>
          )}
          <button type="button" className="ds-button ds-button--secondary" disabled={pending || conversation.listingId == null} onClick={(e) => {
            e.currentTarget.focus()
            setOfferFormOpen(true)
          }}>
            {latestOffer ? 'Make / counter offer' : 'Make an offer'}
          </button>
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

        <Link to={`/report?conversationId=${conversation.id}`} className="ds-text-link chat-report">Report conversation</Link>
      </div>

      {offerFormOpen && (
        <OfferForm
          listing={listing}
          initialOffer={latestOffer}
          onSubmit={handleOffer}
          onCancel={() => setOfferFormOpen(false)}
        />
      )}
    </section>
  )
}

export default Conversation
