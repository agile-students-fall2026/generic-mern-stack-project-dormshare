import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBooking, isLocalOnlyBooking } from '../src/services/bookings.js'
import { loadMockData, setCurrentUserId } from '../src/services/mockDataService.js'
import { mockResponse } from './fixtures.js'

test('local-only booking markers belong to the current account', async (t) => {
  t.after(() => setCurrentUserId(null))
  t.mock.method(globalThis, 'fetch', async () => Response.json(mockResponse()))
  setCurrentUserId('student-2')
  await loadMockData()
  const booking = createBooking({ listingId: 1, borrowerId: 'student-2', startDate: '2030-01-01', endDate: '2030-01-02', totalPrice: 5, message: '' })
  assert.equal(isLocalOnlyBooking(booking.id), true)
  setCurrentUserId('owner-1')
  assert.equal(isLocalOnlyBooking(booking.id), false)
})
