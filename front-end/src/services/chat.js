// Read helpers for chats cached by chatApi.js. Sending messages and offers, starting
// chats and answering offers all go through the server (#104, #210, #211); this file
// no longer changes chats in the browser only (#219).
import { getConversations as getAllConversations } from './mockDataService.js'
import { getUser } from './bookings.js'

// Route params are strings and mock IDs are numbers, so compare as strings.
const sameId = (a, b) => String(a) === String(b)

export const getConversation = (id) => getAllConversations().find((c) => sameId(c.id, id))

export const getLastMessage = (conversation) => conversation.messages.at(-1)

// A chat can be opened before its first message, so it has no time yet.
const lastSentAt = (conversation) => Date.parse(getLastMessage(conversation)?.sentAt) || 0

// Newest conversation first.
export const getConversations = (userId) =>
  getAllConversations()
    .filter((c) => c.participantIds.includes(userId))
    .sort((a, b) => lastSentAt(b) - lastSentAt(a))

export const getOtherParticipant = (conversation, userId) =>
  getUser(conversation.participantIds.find((id) => id !== userId))

// Inbox row text (#257): the item is the heading and the other student is below it,
// so several chats with one student are told apart by item. A direct chat has no
// item, so it keeps the student's name as the heading.
export function getInboxRowLabels(conversation, listing, other) {
  const name = other?.name ?? 'Student'
  if (conversation.listingId == null) return { heading: name, subheading: 'Direct conversation' }
  return { heading: listing?.title ?? 'Listing unavailable', subheading: name }
}

// Why a chat's item is gone, or null when it is still up. A chat stays in the inbox
// and can still be opened; the row is only marked. An owner pausing or unpublishing
// the listing (or it no longer loading) marks it, and so does the requester closing
// the item request this chat answered. Publishing the listing again clears the mark.
export function getChatAvailability(conversation, listing, itemRequests = []) {
  if (conversation.listingId == null) return null
  if (listing?.status !== 'published') return 'Item no longer available'
  const closedRequest = itemRequests.some((request) => request.status === 'closed' &&
    request.responses?.some((response) => sameId(response.conversationId, conversation.id)))
  return closedRequest ? 'Request closed' : null
}

export const getPendingOffer = (conversation) =>
  conversation.messages.findLast((m) => m.type === 'offer' && m.status === 'pending')

export const getLatestOffer = (conversation) =>
  conversation.messages.findLast((m) => m.type === 'offer')

// "2:55 PM" for today, "Nov 1" for older messages.
export function formatSentAt(sentAt) {
  const date = new Date(sentAt)
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
