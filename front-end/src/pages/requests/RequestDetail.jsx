import MessageButton from '../../components/MessageButton.jsx'
import MessageReference from '../../components/MessageReference.jsx'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { formatDate, formatMoney } from '../../services/bookings'
import {
  closeItemRequest, fetchItemRequest, getOfferableListings, sendItemRequestResponse,
} from '../../services/itemRequests'
import { CURRENT_USER_ID, getUser } from '../../services/mockDataService'
import './requests.css'
import '../../styles/messages.css'

// Request detail / respond (prototype m16). Loads the request from the API (#109), so
// requests posted after the app loaded open too.
function RequestDetail({ requestId }) {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    fetchItemRequest(requestId).then(
      (request) => { if (current) setResult({ request }) },
      (error) => { if (current) setResult({ error }) },
    )
    return () => { current = false }
  }, [requestId, attempt])

  if (result?.request) return <RequestView initialRequest={result.request} />

  return (
    <main className="ds-page ds-messages">
      {!result ? (
        <p className="ds-feedback" role="status">Loading request...</p>
      ) : result.error.status === 404 ? (
        <h1 className="ds-heading">Request not found</h1>
      ) : (
        <>
          <h1 className="ds-heading">Request</h1>
          <p className="ds-feedback ds-feedback--error" role="alert">
            Could not load this request. {result.error.message}
          </p>
          <button type="button" className="ds-button ds-button--secondary" onClick={() => {
            setResult(null)
            setAttempt((value) => value + 1)
          }}>Try again</button>
        </>
      )}
      <Link className="ds-text-link" to="/requests-board">Back to requests</Link>
    </main>
  )
}

// Responding opens a chat with the requester about one of your published listings.
function RequestView({ initialRequest }) {
  const navigate = useNavigate()
  const location = useLocation()
  const heading = useRef(null)
  const justPosted = location.state?.requestPosted === true && initialRequest.requesterId === CURRENT_USER_ID
  const [request, setRequest] = useState(initialRequest)
  const listings = getOfferableListings(CURRENT_USER_ID)
  const [form, setForm] = useState({
    listingId: listings[0]?.id ?? '',
    totalPrice: request.targetPrice ?? '',
    message: '',
  })
  const [includeReference, setIncludeReference] = useState(true)
  const [errors, setErrors] = useState({})
  const [sending, setSending] = useState(false)
  const [closing, setClosing] = useState(false)
  const [closeError, setCloseError] = useState(null)

  useEffect(() => {
    if (!justPosted) return
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [justPosted])

  const handleClose = async () => {
    if (closing) return
    setClosing(true)
    setCloseError(null)
    try {
      setRequest(await closeItemRequest(request.id))
    } catch (error) {
      setCloseError(error)
    } finally {
      setClosing(false)
    }
  }

  const requester = getUser(request.requesterId)
  const isOwn = request.requesterId === CURRENT_USER_ID
  const isOpen = request.status === 'open'
  const price = request.targetPrice != null ? `Total budget ${formatMoney(request.targetPrice)}` : 'No budget specified'

  const handleChange = (e) => setForm({ ...form, [e.target.name]: e.target.value })

  // The server creates or continues the chat (#105), so the chat page can open it (#104).
  const respond = async (withOffer) => {
    if (sending) return
    const found = {}
    if (!form.listingId) found.listingId = 'Choose one of your listings.'
    if (withOffer && (form.totalPrice === '' || !(Number(form.totalPrice) >= 0))) {
      found.totalPrice = 'Enter $0 or more.'
    }
    if (!withOffer && !form.message.trim()) found.message = 'Write a message to the requester.'
    if (Object.keys(found).length > 0) {
      flushSync(() => setErrors(found))
      document.getElementById('request-response-' + Object.keys(found)[0])?.focus()
      return
    }
    setErrors(found)

    setSending(true)
    try {
      const conversationId = await sendItemRequestResponse(request.id, {
        listingId: form.listingId,
        message: form.message,
        totalPrice: withOffer ? Number(form.totalPrice) : undefined,
        includeReference,
      })
      navigate(`/inbox?conversation=${conversationId}`)
    } catch (error) {
      // The server names the fields it rejected (#200); show those next to their fields.
      const fields = Object.fromEntries(Object.entries(error.errors ?? {})
        .filter(([field]) => ['listingId', 'message', 'totalPrice'].includes(field)))
      setErrors({ ...fields, form: `Could not send your response. ${error.message}` })
      setSending(false)
    }
  }

  return (
    <main className="ds-page ds-messages">
      <Link to="/requests-board" className="ds-text-link">All requests</Link>
      {location.state?.requestPosted && isOwn && <p className="ds-feedback" role="status">Your request is posted. You can read replies and close it here when you have what you need.</p>}

      <section className="ds-message-surface request-summary">
        <p className="request-eyebrow">{isOwn ? 'Your request' : `${requester?.name ?? 'A member'} needs`}</p>
        <h1 className="ds-heading" ref={heading} tabIndex={justPosted ? -1 : undefined}>{request.itemName}</h1>
        <p>
          {formatDate(request.neededBy)} to {formatDate(request.neededUntil)} · {price} · {request.approximateArea}
        </p>
        {request.details && <p>{request.details}</p>}
        {!isOpen && <p className="request-closed">This request is closed.</p>}
        {!isOwn && isOpen && <MessageButton participantId={request.requesterId} reference={{ type: 'item', id: request.id }}>Message requester</MessageButton>}
      </section>

      {isOwn && (
        <section>
          <h2>Replies</h2>
          {request.responses.length === 0 ? (
            <p>No replies yet. Members can message you or send an offer. Check Messages for direct conversations too.</p>
          ) : (
            <ul className="request-replies">
              {request.responses.map((response) => (
                <li key={response.conversationId}>
                  <span>{getUser(response.responderId)?.name ?? 'Member'}</span>
                  <Link className="ds-text-link" to={`/inbox?conversation=${response.conversationId}`}>Open conversation</Link>
                </li>
              ))}
            </ul>
          )}
          {closeError && (
            <p className="ds-feedback ds-feedback--error" role="alert">Could not close the request. {closeError.message}</p>
          )}
          {isOpen && (
            <div className="ds-message-actions">
              <button className="ds-button ds-message-danger" type="button" disabled={closing} onClick={handleClose}>
                {closing ? 'Closing...' : 'Close request'}
              </button>
            </div>
          )}
        </section>
      )}

      {!isOwn && isOpen && (listings.length === 0 ? (
        <p>
          You have no published listings to offer yet. <Link className="ds-text-link" to="/listings/new">List an item</Link>
        </p>
      ) : (
        <form className="ds-message-form ds-message-surface" onSubmit={(e) => { e.preventDefault(); respond(true) }} noValidate>
          <label>
            <span id="request-response-listingId-label">Item you can offer</span>
            <select name="listingId" id="request-response-listingId" aria-labelledby="request-response-listingId-label" aria-invalid={Boolean(errors.listingId) || undefined} aria-describedby={errors.listingId ? 'request-response-listingId-error' : undefined} value={form.listingId} onChange={handleChange}
              className="ds-field">
              {listings.map((listing) => (
                <option key={listing.id} value={listing.id}>
                  {listing.title} · {formatMoney(listing.price)}/day
                </option>
              ))}
            </select>
            {errors.listingId && <span className="ds-message-error" id="request-response-listingId-error" role="alert">{errors.listingId}</span>}
          </label>

          <label>
            <span id="request-response-totalPrice-label">Amount for {formatDate(request.neededBy)} to {formatDate(request.neededUntil)} (0 = free)</span>
            <span className="request-money">
              <input type="number" name="totalPrice" id="request-response-totalPrice" aria-labelledby="request-response-totalPrice-label" aria-invalid={Boolean(errors.totalPrice) || undefined} aria-describedby={errors.totalPrice ? 'request-response-totalPrice-error' : undefined} min="0" step="0.01" value={form.totalPrice}
                onChange={handleChange} className="ds-field" />
            </span>
            {errors.totalPrice && <span className="ds-message-error" id="request-response-totalPrice-error" role="alert">{errors.totalPrice}</span>}
          </label>

          <label>
            <span id="request-response-message-label">Message</span>
            <textarea name="message" id="request-response-message" aria-labelledby="request-response-message-label" aria-invalid={Boolean(errors.message) || undefined} aria-describedby={errors.message ? 'request-response-message-error' : undefined} rows="3" maxLength={1000} value={form.message} onChange={handleChange}
              placeholder="My projector is available for those dates."
              className="ds-field" />
            {errors.message && <span className="ds-message-error" id="request-response-message-error" role="alert">{errors.message}</span>}
          </label>

          {includeReference && <MessageReference reference={{ type: 'item', id: request.id, available: true, title: request.itemName, href: `/requests?request=${request.id}` }} onRemove={() => setIncludeReference(false)} />}

          {errors.form && <p className="ds-feedback ds-feedback--error" role="alert">{errors.form}</p>}

          <div className="ds-message-actions">
            <button type="submit" className="ds-button ds-button--primary" disabled={sending}>
              {sending ? 'Sending...' : 'Send offer in chat'}
            </button>
            <button className="ds-button ds-button--secondary" type="button" disabled={sending} onClick={() => respond(false)}>
              Send message in chat
            </button>
          </div>
        </form>
      ))}
    </main>
  )
}

export default RequestDetail
