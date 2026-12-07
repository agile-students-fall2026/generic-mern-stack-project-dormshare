import assert from 'node:assert/strict'
import { after, before, mock, test } from 'node:test'
import * as mockDataService from '../src/services/mockDataService.js'
import { getBooking, getListing, getUser } from '../src/services/bookings.js'
import { getConversations, getPendingOffer } from '../src/services/chat.js'
import { mockResponse } from './fixtures.js'

before(async () => {
  mockDataService.setCurrentUserId('owner-1')
  mock.method(globalThis, 'fetch', async () => Response.json(mockResponse()))
  await mockDataService.loadMockData()
})
after(() => mock.restoreAll())

test('new listings are visible to the booking service', () => {
  const listing = mockDataService.createListing({
    title: 'Shared fixture test item',
    category: 'Furniture',
    description: 'A test listing.',
    price: 6,
    rentalTerms: 'Return clean.',
  })

  assert.equal(getListing(listing.id)?.title, listing.title)
})

test('booking users come from the fetched shared store', () => {
  assert.equal(getUser('student-2').name, 'Online borrower')
})

// Bookings the API returns are cached for pages that read synchronously (#93).
test('bookings cached from the API are visible to the booking and dashboard services', () => {
  const booking = { ...getBooking(103), id: 900, status: 'confirmed' }
  mockDataService.cacheRentals([booking])
  assert.equal(getBooking(900).status, 'confirmed')
  assert.ok(mockDataService.getRentals().some((rental) => rental.id === 900))
})

test('shared rentals include examples for every stored status', () => {
  const statuses = new Set(
    mockDataService.getRentalsForOwner('owner-1').map((rental) => rental.status),
  )

  for (const status of [
    'requested',
    'declined',
    'confirmed',
    'active',
    'extension_requested',
    'completed',
    'cancelled',
  ]) {
    assert.ok(statuses.has(status), `missing sample rental for ${status}`)
  }
})

test('owner data excludes records belonging to other owners', () => {
  assert.equal(typeof mockDataService.getListingsForOwner, 'function')
  assert.equal(typeof mockDataService.getRentalsForOwner, 'function')

  assert.ok(
    mockDataService.getListingsForOwner('owner-1').every((listing) => listing.ownerId === 'owner-1'),
  )
  assert.ok(
    mockDataService.getRentalsForOwner('owner-1').every((rental) => rental.ownerId === 'owner-1'),
  )
})

test('chat reads fetched conversations from the shared cache', () => {
  const [conversation] = getConversations('owner-1')
  assert.equal(getConversations('owner-1').length, 1)
  assert.deepEqual(conversation, mockDataService.getConversations()[0])
  assert.equal(getPendingOffer(conversation)?.id, 2)
})

test('chat lists a chat with no messages yet without failing', () => {
  mockDataService.cacheConversation({ id: 99, listingId: 1, participantIds: ['owner-1', 'student-2'], messages: [] })
  assert.deepEqual(getConversations('owner-1').map((conversation) => conversation.id), [1, 99])
})
