// Item request service (#57). Creating, loading, closing, and responding go through
// the back-end (#105, #109); each response is copied into the shared cache in
// mockDataService.js so the board cards and other readers see the change.
import { api } from './api.js'
import {
  cacheConversation,
  cacheItemRequest,
  getItemRequests as getAllItemRequests,
  getListingsForOwner,
} from './mockDataService.js'
import { todayISO } from './bookings.js'
import { getConversation } from './chat.js'

// Route params are strings and mock IDs are numbers, so compare as strings.
const sameId = (a, b) => String(a) === String(b)

export const getItemRequest = (id) => getAllItemRequests().find((r) => sameId(r.id, id))

// Published listings a student can offer in response to a request.
export const getOfferableListings = (userId) =>
  getListingsForOwner(userId).filter((listing) => listing.status === 'published')

export function validateItemRequest({ itemName, neededBy, neededUntil, approximateArea, targetPrice }) {
  const errors = {}
  if (!itemName.trim()) errors.itemName = 'Say what you need.'
  if (!neededBy) errors.neededBy = 'Pick the date you need it from.'
  else if (neededBy < todayISO()) errors.neededBy = 'This date cannot be in the past.'
  if (!neededUntil) errors.neededUntil = 'Pick the date you need it until.'
  else if (!errors.neededBy && neededUntil <= neededBy) errors.neededUntil = 'Must be after the start date.'
  if (!approximateArea.trim()) errors.approximateArea = 'Add an approximate area.'
  if (targetPrice !== '' && !(Number(targetPrice) >= 0)) errors.targetPrice = 'Enter $0 or more, or leave it blank.'
  return errors
}

const requestPath = (id) => `/item-requests/${encodeURIComponent(id)}`

// Resolves to { request } when saved, or { errors } when the form is invalid. The form
// is checked here first, then by the server, whose per-field messages (such as text
// length limits) come back the same way. Other failures reject with an ApiError.
export async function postItemRequest(form) {
  const errors = validateItemRequest(form)
  if (Object.keys(errors).length > 0) return { errors }

  try {
    const request = await api('/item-requests', {
      method: 'POST',
      body: {
        itemName: form.itemName.trim(),
        neededBy: form.neededBy,
        neededUntil: form.neededUntil,
        approximateArea: form.approximateArea.trim(),
        targetPrice: form.targetPrice === '' ? null : Number(form.targetPrice),
        details: form.details.trim(),
      },
    })
    return { request: cacheItemRequest(request) }
  } catch (error) {
    if (error.errors) return { errors: error.errors }
    throw error
  }
}

// Loads one request from the server, including ones posted after the app loaded.
export async function fetchItemRequest(id) {
  return cacheItemRequest(await api(requestPath(id)))
}

export async function closeItemRequest(id) {
  return cacheItemRequest(await api(`${requestPath(id)}/close`, { method: 'PATCH' }))
}

// Responds through the back-end (#105), which creates or continues the chat on the
// server so the chat pages can open it (#104). Pass totalPrice to include an offer for
// the requested dates. Resolves to the conversation ID; rejects with an ApiError.
export async function sendItemRequestResponse(requestId, { listingId, message = '', totalPrice, includeReference = true }) {
  const { request, conversation } = await api(`/item-requests/${encodeURIComponent(requestId)}/responses`, {
    method: 'POST',
    // A <select> gives the listing ID as text, but the route needs a number.
    body: { listingId: Number(listingId), message, totalPrice, includeReference },
  })
  cacheConversation(conversation)
  // The bootstrap only holds your own requests and ones you answered before (#219),
  // so add this request to the cache if it isn't there yet.
  cacheItemRequest(request)
  return conversation.id
}

// The newest response to a request: who sent it, and their latest offer for it
// (or null for a message-only reply). Counteroffers from the requester are not
// counted. Returns null when there are no responses. If the reply's chat isn't in
// the cache yet (someone replied after the app loaded), the reply is still returned
// with chatLoaded false, so it isn't mistaken for "no replies".
export function getLatestResponse(request) {
  const response = request.responses.at(-1)
  if (!response) return null
  const conversation = getConversation(response.conversationId)
  if (!conversation) return { ...response, listingId: null, offer: null, chatLoaded: false }

  const offer = conversation.messages.findLast((m) =>
    m.type === 'offer' && m.senderId === response.responderId && response.messageIds.includes(m.id))
  return { ...response, listingId: conversation.listingId, offer: offer ?? null, chatLoaded: true }
}
