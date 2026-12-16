import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'
import { createTestApp as createApp, fixtureToken } from '../../back-end/test/helpers/app.js'
import { startTestServer } from '../../back-end/test/helpers/server.js'
import { setSessionToken } from '../src/services/api.js'
import { getChatAvailability } from '../src/services/chat.js'
import { fetchConversations, loadConversations } from '../src/services/chatApi.js'
import { getListing } from '../src/services/bookings.js'
import { loadMockData, setCurrentUserId } from '../src/services/mockDataService.js'
import { mockResponse } from './fixtures.js'

// Inbox rows are marked, not removed, when their item or request is taken down.
describe('Inbox marks for taken-down items: labels', () => {
  it('labels the availability the server sends', () => {
    assert.equal(getChatAvailability({ availability: 'listing_unavailable' }), 'Item no longer available')
    assert.equal(getChatAvailability({ availability: 'request_closed' }), 'Request closed')
  })

  it('leaves available, direct and older cached chats unmarked', () => {
    for (const availability of ['available', null, undefined]) {
      assert.equal(getChatAvailability({ availability }), null, String(availability))
    }
    assert.equal(getChatAvailability({}), null)
    assert.equal(getChatAvailability(undefined), null)
  })
})

// Hassan's review on #301: a change by the other person after this user signed in must
// show on the next inbox load, even though the bootstrap cache is kept for the session.
// Conversation 1 is about student-2's Projector (listing 2); owner-1 is the other person.
describe('Inbox marks for taken-down items: changes by the other person after login', () => {
  const nativeFetch = globalThis.fetch
  let app
  let server
  let data
  let ownerToken
  let borrowerToken

  const asUser = (userId, token) => { setCurrentUserId(userId); setSessionToken(token) }
  const send = (path, token, body) => nativeFetch(new URL(`/api${path}`, server.baseUrl), {
    method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body ?? {}),
  }).then((response) => { assert.equal(response.status, 200, path) })
  const inboxMark = async () => getChatAvailability((await fetchConversations()).find((chat) => chat.id === 1))

  before(async () => {
    data = mockResponse()
    app = createApp({ store: { load: async () => data } })
    ownerToken = await fixtureToken(app, 'student-2')
    borrowerToken = await fixtureToken(app, 'owner-1')
    server = await startTestServer(app)
    globalThis.fetch = (url, options) => nativeFetch(new URL(url, server.baseUrl), options)
  })

  beforeEach(async () => {
    data = mockResponse()
    // owner-1's request 2 was answered by student-2 in conversation 1.
    data.itemRequests[1].responses = [{ responderId: 'student-2', conversationId: 1, messageIds: [2] }]
    app.locals.mockDataStore.load = async () => data
    asUser('owner-1', borrowerToken)
    await loadMockData()
  })

  after(async () => {
    setSessionToken(null)
    setCurrentUserId(null)
    globalThis.fetch = nativeFetch
    await server?.close()
  })

  it('marks the chat after the owner pauses the listing, though the bootstrap still says published', async () => {
    assert.equal(await inboxMark(), null)
    await send('/listings/2/status', ownerToken, { status: 'paused' })
    await loadMockData()
    assert.equal(getListing(2).status, 'published', 'the kept bootstrap copy is stale')
    assert.equal(await inboxMark(), 'Item no longer available')
  })

  it('clears the mark after the owner republishes', async () => {
    await send('/listings/2/status', ownerToken, { status: 'paused' })
    assert.equal(await inboxMark(), 'Item no longer available')
    await send('/listings/2/status', ownerToken, { status: 'published' })
    assert.equal(await inboxMark(), null)
  })

  it('marks the chat after the requester closes the request it answered', async () => {
    assert.equal(await inboxMark(), null)
    await send('/item-requests/2/close', borrowerToken)
    assert.equal(await inboxMark(), 'Request closed')
  })

  it('shows the change on the inbox auto-refresh too', async () => {
    await send('/listings/2/status', ownerToken, { status: 'draft' })
    const refreshed = await loadConversations()
    assert.equal(getChatAvailability(refreshed.find((chat) => chat.id === 1)), 'Item no longer available')
  })

  it('shows the same mark to the owner who made the change', async () => {
    await send('/listings/2/status', ownerToken, { status: 'paused' })
    asUser('student-2', ownerToken)
    assert.equal(await inboxMark(), 'Item no longer available')
  })
})
