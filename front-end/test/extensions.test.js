import assert from 'node:assert/strict'
import { after, before, mock, test } from 'node:test'
import * as mockDataService from '../src/services/mockDataService.js'
import { extensionCost, formatMoney, getBooking, getExtensionRequests } from '../src/services/bookings.js'
import { mockResponse } from './fixtures.js'

// Fixture rentals (all owner-1, end date 2026-11-07, $5/day, total $10):
// 104 is active, 105 is extension_requested with no request details.
before(async () => {
  mockDataService.setCurrentUserId('owner-1')
  mock.method(globalThis, 'fetch', async () => Response.json(mockResponse()))
  await mockDataService.loadMockData()
})
after(() => mock.restoreAll())

test('extension cost uses the agreed daily rate', () => {
  assert.equal(extensionCost(getBooking(104), '2026-11-10'), 15)
})

// Requesting and answering extensions is done by the server (bookingsApi.test.js).
test('pending extension requests list only the ones with request details', () => {
  mockDataService.cacheRentals([{ ...getBooking(104), status: 'extension_requested',
    extensionRequest: { newEndDate: '2026-11-10', status: 'pending' } }])
  const pending = getExtensionRequests('owner-1').map((b) => b.id)
  assert.ok(pending.includes(104))
  assert.ok(!pending.includes(105), 'skips requests with no details')
})

test('extension prices are rounded to cents and shown with two decimals', () => {
  const booking = { endDate: '2026-11-07', totalPrice: 38.42, terms: { pricePerDay: 1.1 } }
  assert.equal(extensionCost(booking, '2026-11-10'), 3.3) // raw 3 x 1.1 = 3.3000000000000003
  assert.equal(formatMoney(38.42 + 3.3), '$41.72')
  assert.equal(formatMoney(38.4), '$38.40')
})
