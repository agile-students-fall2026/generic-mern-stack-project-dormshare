import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDate, mergeRanges, rangeUnavailable, validUnavailableDates } from '../../shared/availability.mjs'
const block = { startDate: '2031-02-10', endDate: '2031-02-15' }

test('rental ranges use an exclusive return boundary and reject interior crossings', () => {
  assert.equal(rangeUnavailable([block], '2031-02-09', '2031-02-10'), false)
  assert.equal(rangeUnavailable([block], '2031-02-15', '2031-02-16'), false)
  for (const [start, end] of [['2031-02-09', '2031-02-11'], ['2031-02-12', '2031-02-13'], ['2031-02-01', '2031-02-28']]) {
    assert.equal(rangeUnavailable([block], start, end), true)
  }
})

test('owner ranges merge adjacent and overlapping periods without changing input', () => {
  const ranges = [block, { startDate: '2031-02-09', endDate: '2031-02-11' }, { startDate: '2031-02-15', endDate: '2031-02-17' }]
  const original = structuredClone(ranges)
  assert.deepEqual(mergeRanges(ranges), [{ startDate: '2031-02-09', endDate: '2031-02-17' }])
  assert.deepEqual(ranges, original)
})

test('date validation handles leap years, malformed values and untrusted range fields', () => {
  assert.equal(isDate('2032-02-29'), true)
  assert.equal(isDate('2031-02-29'), false)
  assert.equal(isDate(null), false)
  assert.equal(validUnavailableDates([block]), true)
  for (const invalid of [null, 'dates', [null], [{ ...block, startDate: block.endDate }], [{ ...block, reason: 'private' }], Array(101).fill(block)]) {
    assert.equal(validUnavailableDates(invalid), false)
  }
})
