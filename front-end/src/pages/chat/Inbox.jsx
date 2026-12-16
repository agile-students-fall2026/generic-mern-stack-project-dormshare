import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import Conversation from './Conversation'
import { useAutoRefresh } from './useAutoRefresh'
import { CURRENT_USER_ID, formatDate, getListing } from '../../services/bookings'
import ListingImage from '../../components/ListingImage.jsx'
import { formatSentAt, getChatAvailability, getInboxRowLabels, getLastMessage, getOtherParticipant } from '../../services/chat'
import { fetchConversations, loadConversations } from '../../services/chatApi'
import { cacheConversations, getItemRequests } from '../../services/mockDataService'
import '../../styles/messages.css'
import './chat.css'

function previewText(message) {
  const mine = message.senderId === CURRENT_USER_ID
  if (message.type === 'offer') {
    const label = mine ? 'You offered' : 'Offer received'
    return `${label}: $${message.totalPrice} for ${formatDate(message.startDate)} – ${formatDate(message.endDate)}`
  }
  return mine ? `You: ${message.text}` : message.text
}

// Messages list (prototype m18). /inbox?conversation=<id> opens one conversation (m19).
function Inbox() {
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const conversationId = searchParams.get('conversation')

  if (conversationId) {
    return <Conversation key={`${conversationId}:${location.state?.entryId ?? 'messages'}`} conversationId={conversationId} initialReference={location.state?.draftReference ?? null} />
  }
  return <ConversationList />
}

// Loads the current user's conversations from the API (#104).
function ConversationList() {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    fetchConversations().then(
      (conversations) => { if (current) setResult({ conversations }) },
      (error) => { if (current) setResult({ error }) },
    )
    return () => { current = false }
  }, [attempt])

  // Whether the list is still on screen. A refresh that finishes after you opened a
  // chat must not overwrite the shared cache with its older copy.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  // Shows new conversations and replies without reloading. Only refreshes a list that
  // loaded; a failed refresh keeps the list on screen instead of showing an error.
  useAutoRefresh(async () => {
    if (!result?.conversations) return
    const fresh = await loadConversations()
    if (!mounted.current) return
    const conversations = cacheConversations(fresh)
    setResult((current) => (current?.conversations ? { conversations } : current))
  })

  // Read once per render, not per row: each call copies every cached request.
  const itemRequests = result?.conversations ? getItemRequests() : []

  return (
    <main className="ds-page ds-messages chat-page">
      <h1 className="ds-heading">Messages</h1>
      {!result ? (
        <p className="ds-feedback" role="status">Loading conversations...</p>
      ) : result.error ? (
        <>
          <p className="ds-feedback ds-feedback--error" role="alert">
            Could not load conversations. {result.error.message}
          </p>
          <button type="button" className="ds-button ds-button--secondary" onClick={() => {
            setResult(null)
            setAttempt((value) => value + 1)
          }}>Try again</button>
        </>
      ) : result.conversations.length === 0 ? (
        <p className="ds-feedback">No conversations yet.</p>
      ) : (
        result.conversations.map((c) => {
          const listing = getListing(c.listingId)
          const other = getOtherParticipant(c, CURRENT_USER_ID)
          const last = getLastMessage(c)
          const labels = getInboxRowLabels(c, listing, other)
          const unavailable = getChatAvailability(c, listing, itemRequests)
          return (
            <Link key={c.id} to={`/inbox?conversation=${c.id}`} className={`ds-message-surface chat-card chat-row${unavailable ? ' chat-row--unavailable' : ''}`}>
              {c.listingId != null && <ListingImage listingId={c.listingId} alt={listing?.title ?? ''} />}
              <div className="chat-row-text">
                <h2>{labels.heading}</h2>
                <p className="chat-item-title">{labels.subheading}</p>
                {unavailable && <span className="ds-status chat-unavailable">{unavailable}</span>}
                {last && <p>{previewText(last)}</p>}
                {last && <span className="chat-time">{formatSentAt(last.sentAt)}</span>}
              </div>
            </Link>
          )
        })
      )}
    </main>
  )
}

export default Inbox
