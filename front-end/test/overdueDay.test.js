import assert from 'node:assert/strict'
import { test } from 'node:test'
import { displayStatus, isOverdue, todayISO } from '../src/services/bookings.js'

test('overdue defaults use the UTC day when local time is still yesterday', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-30T01:00:00Z') })
  t.mock.method(Date.prototype, 'toLocaleDateString', () => '2026-12-29')
  const booking = { status: 'active', endDate: '2026-12-29' }
  assert.equal(todayISO(), '2026-12-29', 'date-entry helper remains local')
  assert.equal(isOverdue(booking), true)
  assert.equal(displayStatus(booking), 'overdue')
})

test('overdue defaults do not advance early when local time is tomorrow', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-30T23:00:00Z') })
  t.mock.method(Date.prototype, 'toLocaleDateString', () => '2026-12-31')
  const booking = { status: 'extension_requested', endDate: '2026-12-30' }
  assert.equal(todayISO(), '2026-12-31')
  assert.equal(isOverdue(booking), false)
  assert.equal(displayStatus(booking), 'extension_requested')
  assert.equal(displayStatus(booking, '2026-12-31'), 'overdue', 'explicit comparison dates remain supported')
})
