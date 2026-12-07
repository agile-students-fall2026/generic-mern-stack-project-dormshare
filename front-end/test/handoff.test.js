import assert from 'node:assert/strict'
import { after, before, mock, test } from 'node:test'
import * as mockDataService from '../src/services/mockDataService.js'
import { ITEM_CONDITIONS, canConfirmPickup, canConfirmReturn, getBooking } from '../src/services/bookings.js'
import { mockResponse } from './fixtures.js'

// Fixture rentals (owner-1 lends to student-2): 101 requested, 103 confirmed, 104 active.
// Pickup and return themselves are saved by the server (handoffApi.test.js).
before(async () => {
  mockDataService.setCurrentUserId('owner-1')
  mock.method(globalThis, 'fetch', async () => Response.json(mockResponse()))
  await mockDataService.loadMockData()
})
after(() => mock.restoreAll())

test('only the borrower can confirm pickup, and only on a confirmed booking', () => {
  assert.equal(canConfirmPickup(getBooking(103), 'student-2'), true)
  assert.equal(canConfirmPickup(getBooking(103), 'owner-1'), false)
  assert.equal(canConfirmPickup(getBooking(101), 'student-2'), false)
  assert.equal(canConfirmPickup(getBooking(104), 'student-2'), false)
})

test('only the owner can confirm return, and only on an active booking', () => {
  assert.equal(canConfirmReturn(getBooking(104), 'owner-1'), true)
  assert.equal(canConfirmReturn(getBooking(104), 'student-2'), false)
  assert.equal(canConfirmReturn(getBooking(103), 'owner-1'), false)
})

test('the condition choices are the ones the server accepts (#209)', async () => {
  const { itemConditions } = await import('../../shared/options.mjs')
  assert.deepEqual(ITEM_CONDITIONS, itemConditions)
})
