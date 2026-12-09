import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getInboxRowLabels } from '../src/services/chat.js'

// Inbox rows show the item as the heading and the other student below it (#257).
describe('Inbox row labels (#257)', () => {
  const student = { id: 'student-2', name: 'Sheharyar' }

  it('uses the item title as the heading and the student name below it', () => {
    const labels = getInboxRowLabels({ listingId: 4 }, { id: 4, title: 'Nintendo Switch' }, student)
    assert.deepEqual(labels, { heading: 'Nintendo Switch', subheading: 'Sheharyar' })
  })

  it('tells apart several chats with the same student by item', () => {
    const headings = ['Nintendo Switch', 'Xbox', 'PS5'].map((title, id) =>
      getInboxRowLabels({ listingId: id }, { id, title }, student).heading)
    assert.deepEqual(headings, ['Nintendo Switch', 'Xbox', 'PS5'])
  })

  it('keeps the student name as the heading for a direct chat', () => {
    assert.deepEqual(getInboxRowLabels({ listingId: null }, undefined, student), { heading: 'Sheharyar', subheading: 'Direct conversation' })
  })

  it('falls back when the listing or student is missing', () => {
    assert.deepEqual(getInboxRowLabels({ listingId: 9 }, undefined, undefined), { heading: 'Listing unavailable', subheading: 'Student' })
  })
})
