import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { getConversation } from '../src/services/chat.js'
import { getItemRequest, getLatestResponse } from '../src/services/itemRequests.js'
import { cacheConversation, cacheItemRequest, loadMockData, setCurrentUserId } from '../src/services/mockDataService.js'
import { mockResponse } from './fixtures.js'

// Fixtures: request 2 ("HDMI cable") is from owner-1. student-2 owns the Projector
// and already has a chat with owner-1 about it that contains an old $18 offer.
// Responses are saved by the server (#212); here they are put in the cache the same
// way the API responses are, so only getLatestResponse() is under test.
before(async () => {
  setCurrentUserId('owner-1')
  globalThis.fetch = async () => Response.json(mockResponse())
  await loadMockData()
})

const sentAt = '2099-01-01T09:00:00Z'

// Adds messages to chat 1 and records them as student-2's response to request 2.
function respond(messages, responseIds = messages.map((message) => message.id)) {
  const conversation = getConversation(1)
  cacheConversation({ ...conversation, messages: [...conversation.messages, ...messages] })
  const request = getItemRequest(2)
  const previous = request.responses.find((reply) => reply.conversationId === 1)
  cacheItemRequest({
    ...request,
    responses: previous
      ? request.responses.map((reply) => reply === previous ? { ...reply, messageIds: [...reply.messageIds, ...responseIds] } : reply)
      : [...request.responses, { responderId: 'student-2', conversationId: 1, messageIds: responseIds }],
  })
}

test('a message-only reply in an existing chat does not show the old offer', () => {
  respond([{ id: 50, senderId: 'student-2', type: 'text', text: 'I have one.', sentAt }])

  const response = getLatestResponse(getItemRequest(2))
  assert.equal(response.responderId, 'student-2')
  assert.equal(response.offer, null)
  assert.equal(response.chatLoaded, true)
})

test('a counteroffer from the requester is not credited to the responder', () => {
  const offer = { type: 'offer', startDate: '2099-01-01', endDate: '2099-01-03', sentAt }
  respond([
    { ...offer, id: 51, senderId: 'student-2', totalPrice: 12, status: 'countered' },
    // owner-1's counteroffer is in the chat but not part of student-2's response.
    { ...offer, id: 52, senderId: 'owner-1', totalPrice: 10, status: 'pending' },
  ], [51])
  assert.equal(getConversation(1).messages.at(-1).totalPrice, 10)

  const response = getLatestResponse(getItemRequest(2))
  assert.equal(response.offer.senderId, 'student-2')
  assert.equal(response.offer.totalPrice, 12)
  assert.equal(getItemRequest(2).responses.length, 1, 'one response per chat')
})

test('a reply whose chat is not loaded yet still counts as a reply', () => {
  const request = getItemRequest(2)
  cacheItemRequest({ ...request, responses: [...request.responses, { responderId: 'student-3', conversationId: 999, messageIds: [999] }] })
  assert.deepEqual(getLatestResponse(getItemRequest(2)), {
    responderId: 'student-3', conversationId: 999, messageIds: [999], listingId: null, offer: null, chatLoaded: false,
  })
})
