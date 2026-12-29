import { Link } from 'react-router-dom'
import MessageButton from '../../components/MessageButton.jsx'
import { formatMoney, getListing } from '../../services/bookings'
import { getLatestResponse } from '../../services/itemRequests'
import { CURRENT_USER_ID, getUser } from '../../services/mockDataService'

const formatDate = (isoDate) =>
  new Date(`${isoDate}T00:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })

// Summary of the newest reply to one of your item requests, e.g.
// "Omer offered Projector for $18.00." Returns null when there are no replies.
// If the reply's chat hasn't loaded yet, it says who replied without guessing what.
function latestReply(request) {
  const response = getLatestResponse(request)
  if (!response) return null

  const name = getUser(response.responderId)?.name ?? 'Someone'
  const { offer } = response
  const listing = getListing(response.listingId)
  let text = `${name} sent you a message.`
  if (!response.chatLoaded) text = `${name} replied.`
  else if (offer) text = `${name} offered ${listing?.title ?? 'an item'} for ${formatMoney(offer.totalPrice)}.`
  return { conversationId: response.conversationId, hasOffer: Boolean(offer), text }
}

// One request on the shared board.
function RequestCard({ request }) {
  const isItem = request.type === 'item'
  const isOwnRequest = request.requesterId === CURRENT_USER_ID

  let needed = `Needed by ${formatDate(request.neededBy)}`
  if (request.neededTime) needed += ` at ${request.neededTime}`
  if (isItem) needed = `Needed ${formatDate(request.neededBy)} to ${formatDate(request.neededUntil)}`

  // Your own item request (prototype m14): the newest reply and a link to that chat.
  if (isItem && isOwnRequest) {
    const reply = latestReply(request)
    return (
      <article className="ds-message-surface request-board-card">
        <div>
          <h2>{request.itemName}</h2>
          <p className="ds-message-meta">Your request</p>
          <p>{needed}</p>
          <p>{reply ? reply.text : 'No replies yet.'}</p>
          <div className="request-actions">
            {reply && (
              <Link to={`/inbox?conversation=${reply.conversationId}`}
                className="ds-button ds-button--primary">
                {reply.hasOffer ? 'View offer in Messages' : 'Open in Messages'}
              </Link>
            )}
            <Link to={`/requests?request=${request.id}`} className="ds-button ds-button--secondary">
              Manage request
            </Link>
          </div>
        </div>
        <span className="ds-status">Open request</span>
      </article>
    )
  }

  const requester = getUser(request.requesterId)

  return (
    <article id={`${request.type}-${request.id}`} className="ds-message-surface request-board-card">
      <div>
        <h2>{request.itemName}</h2>
        {isOwnRequest ? <p className="ds-message-meta">Your request</p> : <p className="ds-message-meta">Posted by {requester?.name ?? 'a member'}</p>}
        <p>{needed}</p>
        {request.borrowDuration && <p>For {request.borrowDuration}</p>}
        <p>Area: {request.approximateArea}</p>
        {isItem && request.targetPrice != null && <p>Total budget: {formatMoney(request.targetPrice)}</p>}
        {request.details && <p>{request.details}</p>}
        {!isItem && isOwnRequest && <p className="ds-message-meta">Members can contact you in Messages. This request expires after its needed date.</p>}
        {isItem ? (
          <Link to={`/requests?request=${request.id}`} className="ds-button ds-button--secondary">
            View request
          </Link>
        ) : (
          !isOwnRequest && <MessageButton participantId={request.requesterId} reference={{ type: 'quick', id: request.id }}>Message requester</MessageButton>
        )}
      </div>
      <span className="ds-status">Open request</span>
    </article>
  )
}

export default RequestCard
