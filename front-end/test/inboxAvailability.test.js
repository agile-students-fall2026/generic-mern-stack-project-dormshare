import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getChatAvailability } from '../src/services/chat.js'

// Inbox rows are marked, not removed, when their item or request is taken down.
describe('Inbox marks for taken-down items', () => {
  const chat = { id: 7, listingId: 4 }
  const published = { id: 4, status: 'published' }
  const request = (status, conversationId) => ({ id: 2, status, responses: [{ responderId: 'owner-1', conversationId }] })

  it('leaves chats about published listings unmarked', () => {
    assert.equal(getChatAvailability(chat, published, []), null)
    assert.equal(getChatAvailability(chat, published), null)
  })

  it('marks a chat whose listing was paused or moved back to draft', () => {
    for (const status of ['paused', 'draft']) {
      assert.equal(getChatAvailability(chat, { ...published, status }), 'Item no longer available', status)
    }
  })

  it('marks a chat whose listing no longer loads', () => {
    assert.equal(getChatAvailability(chat, undefined), 'Item no longer available')
  })

  it('clears the mark once the listing is published again', () => {
    assert.equal(getChatAvailability(chat, { ...published, status: 'paused' }), 'Item no longer available')
    assert.equal(getChatAvailability(chat, published), null)
  })

  it('never marks a direct chat, which has no item', () => {
    assert.equal(getChatAvailability({ id: 9, listingId: null }, undefined, [request('closed', 9)]), null)
  })

  it('marks a chat that answered an item request the requester closed', () => {
    assert.equal(getChatAvailability(chat, published, [request('closed', 7)]), 'Request closed')
    // IDs from the API may be numbers or strings.
    assert.equal(getChatAvailability(chat, published, [request('closed', '7')]), 'Request closed')
  })

  it('ignores open requests and closed requests answered in other chats', () => {
    assert.equal(getChatAvailability(chat, published, [request('open', 7)]), null)
    assert.equal(getChatAvailability(chat, published, [request('closed', 8)]), null)
    assert.equal(getChatAvailability(chat, published, [{ id: 3, status: 'closed', responses: [] }]), null)
  })

  it('reports the taken-down listing first when both apply', () => {
    assert.equal(getChatAvailability(chat, { ...published, status: 'paused' }, [request('closed', 7)]), 'Item no longer available')
  })
})
