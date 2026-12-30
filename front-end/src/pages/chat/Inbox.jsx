import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import Conversation from './Conversation'
import { useAutoRefresh } from './useAutoRefresh'
import { CURRENT_USER_ID, formatDate, getListing } from '../../services/bookings'
import ListingImage from '../../components/ListingImage.jsx'
import { formatSentAt, getChatAvailability, getInboxRowLabels, getLastMessage, getOtherParticipant } from '../../services/chat'
import { loadConversations } from '../../services/chatApi'
import { cacheConversations } from '../../services/mockDataService'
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

// Keep one conversation mounted. A hidden mobile sidebar does not fetch or poll.
function useDesktopInbox() {
  const [desktop, setDesktop] = useState(() => window.matchMedia('(min-width: 1024px)').matches)
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)')
    const update = () => setDesktop(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return desktop
}

function Inbox() {
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const conversationId = searchParams.get('conversation')
  const desktop = useDesktopInbox()

  return (
    <main className={`ds-page ds-messages chat-page chat-workspace${conversationId ? ' chat-workspace--selected' : ''}`}>
      <header className="chat-workspace-heading">
        <h1 className="ds-heading">{conversationId && !desktop ? 'Conversation' : 'Messages'}</h1>
        {desktop && <p>Keep your rental plans and conversations in one place.</p>}
      </header>
      <div className="chat-workspace-panels">
        {(desktop || !conversationId) && <ConversationList selectedId={conversationId} />}
        {conversationId ? (
          <Conversation key={`${conversationId}:${location.state?.entryId ?? 'messages'}`} conversationId={conversationId} sourceRequestId={searchParams.get('request')} initialReference={location.state?.draftReference ?? null} />
        ) : desktop && (
          <section className="chat-thread chat-thread--empty" aria-label="Conversation">
            <div>
              <span className="chat-empty-symbol" aria-hidden="true">↗</span>
              <h2>Your conversations, together</h2>
              <p>Choose a conversation to read messages, discuss pickup, or arrange a rental offer.</p>
            </div>
          </section>
        )}
      </div>
    </main>
  )
}

// Loads the current user's conversations from the API (#104).
function ConversationList({ selectedId }) {
  const selected = useRef(selectedId)
  const selectionVersion = useRef(0)
  useEffect(() => {
    selected.current = selectedId
    selectionVersion.current += 1
  }, [selectedId])
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    const version = selectionVersion.current
    loadConversations().then(
      (fresh) => {
        if (!current) return
        const conversations = selected.current || version !== selectionVersion.current ? fresh : cacheConversations(fresh)
        setResult({ conversations })
      },
      (error) => { if (current) setResult({ error }) },
    )
    return () => { current = false }
  }, [attempt])

  // Ignore late refreshes after unmount. While a thread is open, sidebar data
  // stays local so its older response cannot overwrite that thread in the cache.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  // Shows new conversations and replies without reloading. Only refreshes a list that
  // loaded; a failed refresh keeps the list on screen instead of showing an error.
  useAutoRefresh(async () => {
    if (!result?.conversations) return
    const version = selectionVersion.current
    const fresh = await loadConversations()
    if (!mounted.current) return
    const conversations = selected.current || version !== selectionVersion.current ? fresh : cacheConversations(fresh)
    setResult((current) => (current?.conversations ? { conversations } : current))
  })

  return (
    <section className="chat-sidebar" aria-label="Conversations">
      <div className="chat-sidebar-heading"><h2>Conversations</h2>{result?.conversations && <span>{result.conversations.length}</span>}</div>
      <div className="chat-conversation-list">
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
          <div className="ds-feedback"><h2>No conversations yet</h2><p>Open a listing to ask its owner a question or arrange a rental.</p><Link className="ds-text-link" to="/browse">Browse items</Link></div>
        ) : (
          result.conversations.map((c) => {
            const listing = getListing(c.listingId)
            const other = getOtherParticipant(c, CURRENT_USER_ID)
            const last = getLastMessage(c)
            const labels = getInboxRowLabels(c, listing, other)
            const unavailable = getChatAvailability(c)
            return (
              <Link key={c.id} to={`/inbox?conversation=${c.id}`} aria-current={String(selectedId) === String(c.id) ? 'true' : undefined} className={`ds-message-surface chat-card chat-row${unavailable ? ' chat-row--unavailable' : ''}`}>
                {c.listingId != null && <ListingImage listingId={c.listingId} alt={listing?.title ?? ''} />}
                <div className="chat-row-text">
                  <strong className="chat-row-name">{labels.heading}</strong>
                  <p className="chat-item-title">{labels.subheading}</p>
                  {unavailable && <span className="ds-status chat-unavailable">{unavailable}</span>}
                  {last && <p className="chat-preview">{previewText(last)}</p>}
                  {last && <span className="chat-time">{formatSentAt(last.sentAt)}</span>}
                </div>
              </Link>
            )
          })
        )}
      </div>
    </section>
  )
}

export default Inbox
