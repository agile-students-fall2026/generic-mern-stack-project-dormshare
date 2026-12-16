import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createTestApp as createApp } from '../../back-end/test/helpers/app.js'
import { startTestServer } from '../../back-end/test/helpers/server.js'
import { setSessionToken } from '../src/services/api.js'
import { formatRatingSummary, getReputation } from '../src/services/reviews.js'
import { mockResponse } from './fixtures.js'

// The owner's rating under "Listed by" on the item page.
describe('Owner rating summary', () => {
  const review = (overallRating) => ({ overallRating })

  it('shows the average with one decimal and the review count', () => {
    assert.deepEqual(formatRatingSummary({ averageRating: 4.666, reviews: [review(5), review(5), review(4)] }),
      { rated: true, text: '4.7 / 5 · 3 reviews' })
    assert.deepEqual(formatRatingSummary({ averageRating: 4, reviews: [review(4)] }),
      { rated: true, text: '4.0 / 5 · 1 review' })
  })

  it('says "No reviews yet" when nobody has reviewed the user', () => {
    for (const reputation of [{ averageRating: null, reviews: [] }, { reviews: [] }, {}, null, undefined]) {
      assert.deepEqual(formatRatingSummary(reputation), { rated: false, text: 'No reviews yet' })
    }
  })

  it('never shows a broken number', () => {
    assert.equal(formatRatingSummary({ averageRating: Number.NaN, reviews: [review(5)] }).text, 'No reviews yet')
  })
})

// Signed-out visitors can open item pages, so the rating must load without a session.
describe('Owner rating from the public reputation route', () => {
  const nativeFetch = globalThis.fetch
  let server

  before(async () => {
    const data = mockResponse()
    server = await startTestServer(createApp({ store: { load: async () => data } }))
    globalThis.fetch = (url, options) => nativeFetch(new URL(url, server.baseUrl), options)
    setSessionToken(null)
  })

  after(async () => {
    globalThis.fetch = nativeFetch
    await server?.close()
  })

  it('summarizes the reviews an owner received, signed out', async () => {
    // owner-1 received two reviews in the fixtures: 5 and 4.
    assert.equal(formatRatingSummary(await getReputation('owner-1')).text, '4.5 / 5 · 2 reviews')
  })

  it('says "No reviews yet" for an owner nobody has reviewed', async () => {
    // student-2 wrote both fixture reviews but received none.
    assert.equal(formatRatingSummary(await getReputation('student-2')).text, 'No reviews yet')
  })

  it('fails with 404 for an unknown user, which the item page hides', async () => {
    await assert.rejects(getReputation('nobody'), (error) => error.status === 404)
  })
})
